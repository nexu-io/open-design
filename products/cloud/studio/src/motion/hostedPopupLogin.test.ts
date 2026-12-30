// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { safeLocalStorage } from '../utils/safeStorage';

const fixture = vi.hoisted(() => {
  const meta = document.createElement('meta');
  meta.dataset.hostedPopupOrigin = 'https://accounts.example.test';
  meta.dataset.hostedPopupIssuer = meta.dataset.hostedPopupOrigin;
  document.head.append(meta);
  return { accepted: vi.fn(), publish: vi.fn() };
});
vi.mock('./AccountSettings', () => ({
  syncHostedAccountAfterSignIn: async (accept: (value: { appUserId: string }) => boolean) => {
    fixture.accepted();
    if (!accept({ appUserId: 'expected' })) return null;
    fixture.publish();
    return { state: 'signed-in' };
  },
}));
import { beginStudioLogin } from './hostedPopupLogin';
import { getOneTapGeneration } from './googleOneTap';
import { hostedPopupPending } from '../utils/hostedPopup';
import { odSilentSignInFrame, optOutOfOdSilentSignIn, resetOdSilentSignInForTest, startOdSilentSignInIfEligible } from './odSilentSignIn';
import { readAuthPendingDraft, saveAuthPendingDraft, clearAuthPendingDraft } from './authRecoveryStore';
import { dispatchPrivateAccountChanged, setPrivateSwrIdentity } from './swrCache';

const email = 'guest@example.test';
const account = { appUserId: 'expected', sessionId: 'initial', email };
const options = {
  returnTo: '/agent', hookId: 'header_signin', complete: vi.fn(), cancel: vi.fn(),
  beforeRedirect: vi.fn(), disconnect: vi.fn(),
};
const attempts: ReturnType<typeof beginStudioLogin>[] = [];
function begin() {
  const attempt = beginStudioLogin(options);
  attempts.push(attempt);
  return attempt;
}
const read = vi.fn(async () => Response.json({ current: account }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', read);
  vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  resetOdSilentSignInForTest();
});
afterEach(() => {
  attempts.splice(0).forEach(attempt => attempt.abort());
  safeLocalStorage()?.clear();
  clearAuthPendingDraft();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('accepts the same cookie account once, suspends One Tap and background sync, and retains manual drafts', async () => {
  const generation = getOneTapGeneration();
  saveAuthPendingDraft({ action: 'start_session', instruction: 'previous draft', autoResume: true });
  const attempt = begin();
  expect(hostedPopupPending()).toBe(true);
  expect(getOneTapGeneration()).toBeGreaterThan(generation);
  expect(startOdSilentSignInIfEligible()).toBeNull();
  await Promise.all([attempt.exchange(email), attempt.exchange(email)]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith('https://accounts.example.test/api/auth/account/resolve',
    expect.objectContaining({ credentials: 'include', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' }));
  expect(odSilentSignInFrame.run).toHaveBeenCalledOnce();
  expect(fixture.publish).toHaveBeenCalledOnce();
  expect(options.complete).toHaveBeenCalledOnce();
  expect(readAuthPendingDraft()?.instruction).toBe('previous draft');
  expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
  expect(hostedPopupPending()).toBe(false);
  attempt.fallback();
  expect(window.location.assign).not.toHaveBeenCalled();
});

it.each(['dismiss', 'logout', 'switch', 'newer', 'other tab'])('retires late session callbacks after %s', async reason => {
  const pending = Promise.withResolvers<boolean>();
  vi.mocked(odSilentSignInFrame.run).mockReturnValueOnce(pending.promise);
  const attempt = begin();
  const exchange = attempt.exchange(email);
  await vi.advanceTimersByTimeAsync(1);
  expect(odSilentSignInFrame.run).toHaveBeenCalledOnce();
  if (reason === 'dismiss') attempt.abort();
  if (reason === 'logout') optOutOfOdSilentSignIn();
  if (reason === 'switch') dispatchPrivateAccountChanged(false);
  if (reason === 'newer') begin();
  if (reason === 'other tab') safeLocalStorage()?.removeItem('om.hosted-popup.owner.v1');
  pending.resolve(true);
  await exchange;
  expect(fixture.publish).not.toHaveBeenCalled();
  expect(options.complete).not.toHaveBeenCalled();
  expect(window.location.assign).not.toHaveBeenCalled();
});

it.each(['address', 'session', 'timeout'])('saves once before redirect for a mismatched or unavailable %s', async reason => {
  const attempt = begin();
  if (reason === 'session') {
    read.mockResolvedValueOnce(Response.json({ current: account }));
    read.mockResolvedValueOnce(Response.json({ current: { ...account, sessionId: 'replaced' } }));
  }
  if (reason === 'timeout') vi.mocked(odSilentSignInFrame.run).mockResolvedValueOnce(false);
  await attempt.exchange(reason === 'address' ? 'another@example.test' : email);
  attempt.fallback();
  expect(options.beforeRedirect).toHaveBeenCalledOnce();
  expect(window.location.assign).toHaveBeenCalledOnce();
  expect(options.beforeRedirect.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(window.location.assign).mock.invocationCallOrder[0]);
  expect(fixture.publish).not.toHaveBeenCalled();
});

function deliverBrowserEvent(target: EventTarget, event: StorageEvent | MessageEvent) {
  target.dispatchEvent(event);
}

it.each(['switch', 'invalid', 'logout', 'opt-out'])('discards an attempt on a cross-tab %s but keeps its own login', reason => {
  const attempt = begin();
  const notify = (key: string, newValue: string) => deliverBrowserEvent(window, new StorageEvent('storage', { key, newValue }));
  notify('om:account-switch-pending', JSON.stringify({ via: 'login' }));
  expect(attempt.current()).toBe(true);
  if (reason === 'logout') notify('ogsd.logoutPending.v1', 'pending');
  else if (reason === 'opt-out') notify('om_od_silent_signin_opt_out', '1');
  else notify('om:account-switch-pending', reason === 'invalid' ? '{' : JSON.stringify({ via: reason }));
  expect(attempt.current()).toBe(false);
  expect(options.cancel).toHaveBeenCalledOnce();
  expect(window.location.assign).not.toHaveBeenCalled();
});

it('ignores a late popup probe when the user chooses another method in the same dialog', async () => {
  const attempt = begin();
  const probe = Promise.withResolvers<Response>();
  const popup = { closed: false, close: vi.fn(), focus: vi.fn(), location: { replace: vi.fn() } } as unknown as Window;
  const open = vi.spyOn(window, 'open').mockReturnValue(popup);
  read.mockResolvedValueOnce(Response.json({ url: 'https://accounts.google.com/authorize' }));
  read.mockReturnValueOnce(probe.promise);
  const pending = attempt.popup('google');
  expect(open).toHaveBeenCalledOnce();
  const attemptId = open.mock.calls[0]![1]!.slice('om-auth-popup-'.length);
  await vi.advanceTimersByTimeAsync(1);
  deliverBrowserEvent(window, new MessageEvent('message', {
    origin: window.location.origin, source: popup,
    data: { type: 'om:auth-popup-result', status: 'success', ts: Date.now(), attemptId },
  }));
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledTimes(2);
  attempt.retirePopup();
  probe.resolve(Response.json({ popupReady: false }));
  await pending;
  expect(attempt.current()).toBe(true);
  expect(window.location.assign).not.toHaveBeenCalled();
  await attempt.exchange(email);
  expect(options.complete).toHaveBeenCalledOnce();
});

it.each(['ordinary', 'doNotTrack', 'globalPrivacyControl', 'tracking=off'])('carries %s tracking through hosted popup confirmation', async signal => {
  const original = location.href;
  onTestFinished(() => {
    history.replaceState(null, '', original);
    document.cookie = 'od_device_id=; Max-Age=0; Path=/';
  });
  document.cookie = 'od_device_id=11111111-1111-4111-8111-111111111111; Path=/';
  if (signal === 'tracking=off') history.replaceState(null, '', '/?tracking=off');
  if (signal === 'doNotTrack') vi.stubGlobal('navigator', { doNotTrack: '1' });
  if (signal === 'globalPrivacyControl') vi.stubGlobal('navigator', { globalPrivacyControl: true });
  const popup = { closed: false, close: vi.fn(), focus: vi.fn(), location: { replace: vi.fn() } } as unknown as Window;
  vi.spyOn(window, 'open').mockReturnValue(popup);
  read.mockResolvedValueOnce(Response.json({ url: 'https://accounts.google.com/authorize' }));
  read.mockResolvedValueOnce(Response.json({ popupReady: true }));
  const pending = begin().popup('google');
  await vi.advanceTimersByTimeAsync(1);
  const callback = new URL(JSON.parse(String(vi.mocked(fetch).mock.calls[0]![1]?.body)).callbackURL).searchParams;
  const attemptId = callback.get('popup_id');
  // The opener can lose the original signal while the provider window is open.
  history.replaceState(null, '', original);
  vi.stubGlobal('navigator', { doNotTrack: '0' });
  deliverBrowserEvent(window, new MessageEvent('message', {
    origin: location.origin, source: popup,
    data: { type: 'om:auth-popup-result', status: 'success', ts: Date.now(), attemptId },
  }));
  await pending;
  expect(options.complete).toHaveBeenCalledOnce();
  const frame = new URL(vi.mocked(odSilentSignInFrame.run).mock.calls[0]![0], location.origin).searchParams;
  expect(frame.get('returnTo')).toBe('/auth/silent-complete?popup_id=' + attemptId);
  for (const params of [callback, frame]) {
    expect(params.get('tracking')).toBe(signal === 'ordinary' ? null : 'off');
    expect(params.has('device_id')).toBe(signal === 'ordinary');
  }
});

it('honors a new browser opt-out when confirming a hosted email login', async () => {
  const attempt = begin();
  attempt.chooseEmail();
  vi.stubGlobal('navigator', { globalPrivacyControl: true });
  await attempt.exchange(email);
  const frame = new URL(vi.mocked(odSilentSignInFrame.run).mock.calls[0]![0], location.origin);
  expect(frame.searchParams.get('tracking')).toBe('off');
  expect(frame.searchParams.has('device_id')).toBe(false);
  expect(options.complete).toHaveBeenCalledOnce();
});

it('reserves one window and submits one provider request for rapid clicks, then saves once on 429', async () => {
  const attempt = begin();
  const popup = { closed: false, close: vi.fn(), focus: vi.fn() } as unknown as Window;
  const open = vi.spyOn(window, 'open').mockReturnValue(popup);
  read.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await Promise.all([attempt.popup('google'), attempt.popup('google'), attempt.popup('github')]);
  expect(open).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(options.beforeRedirect).toHaveBeenCalledOnce();
  expect(window.location.assign).toHaveBeenCalledOnce();
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

it.each([false, true])('keeps the cloud surface on social and email requests with DNT=%s', async dnt => {
  if (dnt) vi.stubGlobal('navigator', { doNotTrack: '1' });
  const attempt = beginStudioLogin({ ...options, studioId: 'design', workType: 'design' });
  attempts.push(attempt);
  const popup = { closed: false, close: vi.fn(), focus: vi.fn(), location: { replace: vi.fn() } } as unknown as Window;
  vi.spyOn(window, 'open').mockReturnValue(popup);
  read.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await attempt.popup('google');
  const [input, init] = vi.mocked(fetch).mock.calls[0]!;
  const social = new URL(String(input)).searchParams;
  const callback = new URL(JSON.parse(String(init?.body)).callbackURL).searchParams;
  const redirect = new URL(String(vi.mocked(window.location.assign).mock.calls[0]![0]), location.origin).searchParams;
  const email = attempt.emailAttribution();
  expect(social.getAll('surface')).toEqual(['cloud_web']);
  expect(email.getAll('surface')).toEqual(['cloud_web']);
  if (dnt) {
    expect([...social]).toEqual([['surface', 'cloud_web']]);
    expect([...email]).toEqual([['surface', 'cloud_web']]);
    expect(callback.get('tracking')).toBe('off');
    expect(redirect.get('tracking')).toBe('off');
    return;
  }
  expect(social.get('entry_id')).toBeTruthy();
  for (const key of ['entry_id', 'hook_id', 'studio', 'work_type']) {
    expect(email.get(key)).toBe(social.get(key));
    expect(callback.get(key)).toBe(social.get(key));
    expect(redirect.get(key)).toBe(social.get(key));
  }
});

it('lets the user change providers after denial, keeping the entry but issuing a fresh attribution attempt', async () => {
  const attempt = beginStudioLogin({ ...options, hookId: 'studio_generate', entryId: 'original', studioId: 'games' });
  attempts.push(attempt);
  const popup = { closed: false, close: vi.fn(), focus: vi.fn(), location: { replace: vi.fn() } } as unknown as Window;
  const open = vi.spyOn(window, 'open').mockReturnValue(popup);
  const ids = new Set<string>();
  for (const provider of ['google', 'github'] as const) {
    read.mockResolvedValueOnce(Response.json({ url: provider === 'google' ? 'https://accounts.google.com/' : 'https://github.com/' }));
    const result = attempt.popup(provider);
    await vi.advanceTimersByTimeAsync(1);
    const attemptId = open.mock.calls.at(-1)![1]!.slice('om-auth-popup-'.length);
    const [input, init] = vi.mocked(fetch).mock.calls.at(-1)!;
    const params = new URL(String(input)).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      surface: 'cloud_web', hook_id: 'onboarding_signin', entry_id: 'original', studio: 'game',
      attempt_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    ids.add(params.get('attempt_id')!);
    const body = JSON.parse(String(init?.body));
    expect(body.errorCallbackURL).toBe(window.location.origin + '/auth/popup-error/' + attemptId);
    expect(new URL(body.callbackURL).searchParams.get('popup_id')).toBe(attemptId);
    deliverBrowserEvent(window, new MessageEvent('message', {
      origin: window.location.origin, source: popup,
      data: { type: 'om:auth-popup-result', status: provider === 'google' ? 'cancelled' : 'provider-error', ts: Date.now(), attemptId },
    }));
    await result;
  }
  expect(ids.size).toBe(2);
  expect(options.disconnect.mock.calls).toEqual([[false], [true]]);
  expect(window.location.assign).not.toHaveBeenCalled();
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

it('keeps a configured email-only dialog and projects only public challenge fields', async () => {
  const attempt = begin();
  read.mockResolvedValueOnce(Response.json({
    providers: ['email', 'unrecognized'], extra: 'unused',
    turnstile: { enabled: true, siteKey: 'fixture', extra: 'unused' },
  }));
  await expect(attempt.providers()).resolves.toStrictEqual({
    providers: ['email'], forgotPasswordUrl: new URL('/cloud/forgot-password', location.origin).href,
    turnstile: { enabled: true, siteKey: 'fixture' },
  });
  expect(window.location.assign).not.toHaveBeenCalled();
});

it.each(['confirmed', 'cancelled'])('requires the original guest login attempt for manual 401 recovery (%s)', async outcome => {
  setPrivateSwrIdentity(null);
  const draft = { action: 'start_session', instruction: 'guest-text', idempotencyKey: 'guest-id' } as const;
  saveAuthPendingDraft(draft, null);
  const publish = () => setPrivateSwrIdentity({ userId: 'first', workspaceId: 'w' });
  try {
    const attempt = begin();
    if (outcome === 'confirmed') {
      fixture.publish.mockImplementationOnce(publish);
      await attempt.exchange(email);
      expect(options.complete).toHaveBeenCalledOnce();
      expect(readAuthPendingDraft()).toMatchObject(draft);
      expect(readAuthPendingDraft()?.autoResume).not.toBe(true);
    } else {
      attempt.abort();
      publish();
      expect(readAuthPendingDraft()).toBeNull();
    }
  } finally {
    setPrivateSwrIdentity(null);
  }
});

it('keeps the dialog available for email sign-in after a confirmed GitHub verification failure', async () => {
  const attempt = begin();
  const popup = { closed: false, close: vi.fn(), focus: vi.fn(), location: { replace: vi.fn() } } as unknown as Window;
  const open = vi.spyOn(window, 'open').mockReturnValue(popup);
  read.mockResolvedValueOnce(Response.json({ url: 'https://github.com/' }));
  const result = attempt.popup('github');
  await vi.advanceTimersByTimeAsync(1);
  const attemptId = open.mock.calls[0]![1]!.slice('om-auth-popup-'.length);
  deliverBrowserEvent(window, new MessageEvent('message', {
    origin: window.location.origin, source: popup,
    data: { type: 'om:auth-popup-result', status: 'provider-error', signInHint: 'github_email_unverified', ts: Date.now(), attemptId },
  }));
  await result;
  expect(options.disconnect).toHaveBeenCalledWith('github_email_unverified');
  expect(window.location.assign).not.toHaveBeenCalled();
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});
