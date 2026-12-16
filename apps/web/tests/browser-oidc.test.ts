import { afterEach, expect, it, vi } from 'vitest';
import { startBrowserOidcLoginIfSupported } from '../src/providers/daemon';

const status = { loggedIn: false, user: null, profile: 'cloud', configPath: '' };
afterEach(() => vi.unstubAllGlobals());

it('keeps device login local unless the server advertises browser OIDC', () => {
  expect(startBrowserOidcLoginIfSupported(null)).toBe(false);
  expect(startBrowserOidcLoginIfSupported(status)).toBe(false);
  expect(startBrowserOidcLoginIfSupported({ ...status, authFlow: 'device_cli' })).toBe(false);
});

it('preserves the relative route, query and fragment through login', () => {
  const assign = vi.fn();
  vi.stubGlobal('window', { location: { assign, pathname: '/p/a', search: '?a=1&b=2', hash: '#x' } });
  for (const loginUrl of ['', '/custom']) {
    expect(startBrowserOidcLoginIfSupported({ ...status, authFlow: 'browser_oidc', loginUrl })).toBe(true);
    expect(assign).toHaveBeenLastCalledWith((loginUrl || '/auth/login') + '?returnTo=%2Fp%2Fa%3Fa%3D1%26b%3D2%23x');
  }
});
