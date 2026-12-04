// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InstanceProviderSettings } from '../../src/components/byok/InstanceProviderSettings';
import { I18nProvider } from '../../src/i18n';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers the operator provider and uses its reference when checking the connection', async () => {
  const provider = { label: 'Studio', protocol: 'openai', model: 'studio-model', baseUrl: 'https://gateway.example/v1', keySuffix: '1234' };
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/test/connection') {
      expect(JSON.parse(String(init?.body))).toMatchObject({ credentialSource: 'instance', apiKey: '', mode: 'provider' });
      return Response.json({ ok: true, kind: 'success', sample: 'ok', latencyMs: 1 });
    }
    return Response.json({ provider });
  });
  vi.stubGlobal('fetch', fetchMock);
  const onSelect = vi.fn();
  render(<I18nProvider initial="en"><InstanceProviderSettings selected={false} onSelect={onSelect} /></I18nProvider>);
  fireEvent.click(await screen.findByRole('checkbox', { name: /studio-model/ }));
  expect(onSelect).toHaveBeenCalledWith(provider);
  expect(screen.getByText(/••••1234/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Test' }));
  expect(await screen.findByText(/Connected.*ok/)).toBeTruthy();
});
