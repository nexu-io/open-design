// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { openDesignLocalizedUrl, routerUrl, siteOrigin } from './navigationUrls';

afterEach(() => {
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  vi.unstubAllEnvs();
});

function mount(origin: string) {
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
    origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
    authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game/build',
  }));
  resetPublicBaseCache();
}

it.each(['https://test.example', 'https://open-design.ai'])('keeps site links outside Studio on %s', origin => {
  mount(origin);
  expect(siteOrigin()).toBe(origin);
  expect(openDesignLocalizedUrl('zh-CN', '/help/')).toBe(origin + '/zh/help/');
  expect(openDesignLocalizedUrl('en', '/affiliates/')).toBe(origin + '/affiliates/');
  expect(openDesignLocalizedUrl('en', '/updates/')).toBe(origin + '/updates/');
  expect(openDesignLocalizedUrl('zh-CN', '/updates/')).toBe(origin + '/zh/updates/');
});

it.each([
  ['en', ''],
  ['zh-CN', '/zh'],
  ['ja', '/ja'],
  ['ko', '/ko'],
  ['de', '/de'],
  ['fr', '/fr'],
  ['ru', '/ru'],
  ['es', '/es'],
  ['pt-BR', '/pt-br'],
  ['it', '/it'],
  ['tr', '/tr'],
] as const)('maps locale %s to %s prefix for /updates/ and /help/ on merged and standalone hosts', (locale, prefix) => {
  expect(openDesignLocalizedUrl(locale, '/updates/')).toBe(`https://open-design.ai${prefix}/updates/`);
  expect(openDesignLocalizedUrl(locale, '/help/')).toBe(`https://open-design.ai${prefix}/help/`);
  mount('https://merged.example.test');
  expect(openDesignLocalizedUrl(locale, '/updates/')).toBe(`https://merged.example.test${prefix}/updates/`);
  expect(openDesignLocalizedUrl(locale, '/help/')).toBe(`https://merged.example.test${prefix}/help/`);
});

it('uses the configured Router origin on Test and hides an unconfigured entry', () => {
  mount('https://test.example');
  expect(routerUrl('en')).toBeNull();
  vi.stubEnv('VITE_ROUTER_ORIGIN', 'https://router.example/');
  expect(routerUrl('ja')).toBe('https://router.example/ja/?od_locale=ja');
  expect(routerUrl('de')).toBe('https://router.example/?od_locale=en');
  vi.stubEnv('VITE_ROUTER_ORIGIN', '');
  expect(routerUrl('en')).toBeNull();
});

it('preserves standalone site destinations and production Router defaults', () => {
  expect(siteOrigin()).toBe('https://open-design.ai');
  expect(routerUrl('zh-CN')).toBe('https://router.open-design.ai/zh/?od_locale=zh');
  mount('https://open-design.ai');
  expect(routerUrl('en')).toBe('https://router.open-design.ai/?od_locale=en');
});
