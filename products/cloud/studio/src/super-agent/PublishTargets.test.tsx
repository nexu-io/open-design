// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { I18nProvider, LOCALE_STORAGE_KEY } from '../i18n/I18n';
import { PublishTargets } from './PublishTargets';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './gamePublish/platforms';
import { PLAYABLE_NETWORKS } from './gamePublish/playableNetworks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const origLanguages = navigator.languages;
const origLanguage = navigator.language;

afterEach(() => {
  delete (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__;
  localStorage.removeItem(LOCALE_STORAGE_KEY);
  Object.defineProperty(navigator, 'languages', { value: origLanguages, configurable: true });
  Object.defineProperty(navigator, 'language', { value: origLanguage, configurable: true });
});

it('features five China platforms and full platform directory for China audience', async () => {
  (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'CN';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets /></I18nProvider>));
    const names = [...host.querySelectorAll('[role="img"]')].map(mark => mark.getAttribute('aria-label'));
    expect(names).toEqual(['WeChat Mini Game', 'Douyin Mini Game', 'QQ Mini Game', 'TapTap', 'Xiaohongshu Mini Tool']);
    const trigger = host.querySelector('button')!;
    expect(trigger.textContent).toBe('View all');
    await act(async () => trigger.click());

    const platforms = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Platforms"] li')].map(li => li.lastElementChild?.textContent);
    expect(platforms).toContain('OpenDesign');
    for (const id of ENABLED_PUBLISH_PLATFORMS) {
      const target = gamePublishPlatform(id)!;
      expect(platforms).toContain(target.name);
    }
    expect(platforms.length).toBe(ENABLED_PUBLISH_PLATFORMS.length + 1);
    const networks = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Ad networks"] li')].map(li => li.lastElementChild?.textContent);
    expect(networks).toEqual(PLAYABLE_NETWORKS.map(item => item.short ?? item.name));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('features five global destinations and hides China-only platforms for global audience', async () => {
  (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'US';
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en"><PublishTargets /></I18nProvider>));
    const names = [...host.querySelectorAll('[role="img"]')].map(mark => mark.getAttribute('aria-label'));
    expect(names).toEqual(['itch.io', 'Telegram Mini App', 'Google Ads', 'Meta', 'TikTok / Pangle']);
    const trigger = host.querySelector('button')!;
    await act(async () => trigger.click());

    const platforms = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Platforms"] li')].map(li => li.lastElementChild?.textContent);
    expect(platforms).toEqual(['OpenDesign', 'Playgama', 'CrazyGames', 'itch.io', 'Telegram Mini App', 'SUD OpenPaaS']);
    expect(platforms).not.toContain('WeChat Mini Game');
    expect(platforms).not.toContain('Douyin Mini Game');
    expect(platforms).not.toContain('TapTap');
    const networks = [...document.querySelectorAll('.om-game-targets-directory ul[aria-label="Ad networks"] li')].map(li => li.lastElementChild?.textContent);
    expect(networks).toEqual(PLAYABLE_NETWORKS.map(item => item.short ?? item.name));
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('still resolves global destinations when an unsupported browser language falls back to en with a non-CN IP', async () => {
  (globalThis as { __OM_IP_COUNTRY__?: unknown }).__OM_IP_COUNTRY__ = 'NL';
  Object.defineProperty(navigator, 'languages', { value: ['nl-NL', 'nl'], configurable: true });
  Object.defineProperty(navigator, 'language', { value: 'nl-NL', configurable: true });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<I18nProvider><PublishTargets /></I18nProvider>));
    const names = [...host.querySelectorAll('[role="img"]')].map(mark => mark.getAttribute('aria-label'));
    expect(names).toEqual(['itch.io', 'Telegram Mini App', 'Google Ads', 'Meta', 'TikTok / Pangle']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
