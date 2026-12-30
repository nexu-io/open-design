// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.head.replaceChildren();
});

it.each([
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36', 'https://id.example.test'],
  // The 1.0 shell exposes no bridge, so its user agent is the only signal.
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/160.0.0.0 Electron/46.0.0 Safari/537.36', null],
])('offers in-page sign-in to browsers but not to the desktop app (%s)', async (userAgent, expected) => {
  const meta = document.createElement('meta');
  meta.setAttribute('data-hosted-popup-origin', 'https://id.example.test');
  meta.setAttribute('data-hosted-popup-issuer', 'https://id.example.test');
  document.head.append(meta);
  vi.stubGlobal('navigator', { userAgent });
  const { usesEmbeddedGuestSignIn } = await import('../motion/entitlementModalBus');
  const { hostedPopupApi } = await import('./hostedPopup');
  expect(hostedPopupApi).toBe(expected);
  expect(usesEmbeddedGuestSignIn()).toBe(expected !== null);
});
