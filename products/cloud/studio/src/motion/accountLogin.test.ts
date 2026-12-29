// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildLoginUrl, isSignupGrantLanding } from './accountLogin';
import { optOutOfOdSilentSignIn, resetOdSilentSignInAfterSignIn } from './odSilentSignIn';

const environment = vi.hoisted(() => ({ desktop: false }));
vi.mock('../utils/platformHost', () => ({
  isDesktopApp: () => environment.desktop,
}));

beforeEach(() => {
  environment.desktop = false;
  resetOdSilentSignInAfterSignIn();
});
afterEach(resetOdSilentSignInAfterSignIn);

it('requires fresh authentication for full-page and popup sign-in after confirmed logout', () => {
  const returnTo = '/game?from=gallery#play';
  const deviceId = '11111111-1111-4111-8111-111111111111';
  const attribution = { hookId: 'header_signin', entryId: 'entry', deviceId };
  const params = (popup: boolean) => new URL(buildLoginUrl(returnTo, {
    ...attribution,
    popup,
    ...(popup ? { popupAttemptId: 'attempt' } : {}),
  }), window.location.origin).searchParams;

  expect(params(false).has('prompt')).toBe(false);

  optOutOfOdSilentSignIn();
  expect(Object.fromEntries(params(false))).toEqual({
    returnTo,
    prompt: 'login',
    surface: 'cloud_web',
    hook_id: 'header_signin',
    entry_id: 'entry',
    device_id: deviceId,
  });
  expect(Object.fromEntries(params(true))).toEqual({
    returnTo,
    prompt: 'login',
    popup: '1',
    popup_id: 'attempt',
    surface: 'cloud_web',
    hook_id: 'header_signin',
    entry_id: 'entry',
    device_id: deviceId,
  });

  // Merely starting (or cancelling) sign-in does not reset the logout choice.
  expect(params(false).get('prompt')).toBe('login');
  resetOdSilentSignInAfterSignIn();
  expect(params(false).has('prompt')).toBe(false);
});

it('does not change the separate desktop login flow', () => {
  environment.desktop = true;
  optOutOfOdSilentSignIn();
  const login = new URL(buildLoginUrl('/', { deviceId: 'device' }), window.location.origin);
  expect(login.searchParams.has('prompt')).toBe(false);
});

it.each([
  ['/agent', true],
  ['/agent/?utm_source=launch', true],
  ['/explore', true],
  ['/agent/chat-id', false],
  ['/agent?mode=motion', false],
  ['/create/text-to-image', false],
  ['/explore/community', false],
] as const)('shows the signup offer only on landing pages (%s)', (path, expected) => {
  expect(isSignupGrantLanding(new URL(path, 'https://studio.example.test'))).toBe(expected);
});

it('pairs known login hooks before navigation and drops unpaired or suppressed attribution', () => {
  const login = (hookId?: string, entryId?: string) =>
    new URL(buildLoginUrl('/', { hookId, entryId }), window.location.origin).searchParams;
  for (const [source, hook] of [
    ['header_signin', 'header_signin'], ['bf_banner', 'campaign_cta'], ['template_use', 'onboarding_signin'],
    ['explore_grant_float_card', 'onboarding_signin'], ['studio_generate', 'onboarding_signin'],
    ['settings_signin', 'settings_signin'], ['mcp_oauth', 'cli_login'],
  ] as const) {
    const params = login(source);
    expect(params.get('hook_id')).toBe(hook);
    expect(params.get('entry_id')).toMatch(/^[a-f0-9-]{36}$/);
    expect(login(source, 'clicked').get('entry_id')).toBe('clicked');
  }
  for (const params of [login(), login('unknown', 'orphan'), login('constructor', 'orphan')]) {
    expect(params.has('hook_id')).toBe(false);
    expect(params.has('entry_id')).toBe(false);
  }
  vi.stubGlobal('navigator', { globalPrivacyControl: true });
  try {
    const suppressed = login('settings_signin', 'clicked');
    for (const key of ['hook_id', 'entry_id', 'device_id']) expect(suppressed.has(key)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
