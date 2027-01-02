// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { SettingsCenter } from './SettingsCenter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const loaded = vi.hoisted(() => new Set<string>());
vi.mock('./ChannelSettings', () => {
  loaded.add('channels');
  return { ChannelSettings: () => <div data-panel="channels" /> };
});
vi.mock('./AccountSettingsPanel', () => {
  loaded.add('account');
  return { AccountSettings: ({ subscription }: { subscription: boolean }) =>
    <div data-panel={subscription ? 'subscription' : 'account'} /> };
});

it('loads only the selected panel and keeps navigation mounted across tab changes', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = async (section: 'general' | 'channels' | 'subscription' | 'account') => {
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <SettingsCenter section={section} onSection={() => {}} openConnections={() => {}} />
      </I18nProvider>,
    ));
  };
  try {
    await show('general');
    const nav = host.querySelector('nav');
    expect(nav).toBeTruthy();
    expect(loaded.size).toBe(0);
    for (const section of ['channels', 'subscription', 'account'] as const) {
      await show(section);
      await vi.waitFor(() => expect(host.querySelector('[data-panel]')?.getAttribute('data-panel')).toBe(section));
      expect(host.querySelector('nav')).toBe(nav);
      if (section === 'channels') expect([...loaded]).toEqual(['channels']);
    }
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
