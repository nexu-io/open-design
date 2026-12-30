// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ensureLocaleNamespaces, I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { AccountSettings, type PersonalAccessTokenRecord } from './AccountSettingsPanel';

const hooks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => true }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  setCachedCloudDisklessMode(null);
  resetAccountSummaryCacheForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('hides #account-tokens and skips /motion-api/tokens calls when patAuthEnabled is false', async () => {
  setCachedCloudDisklessMode(true);
  hooks.request.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('account/summary')) {
      return {
        authenticated: true,
        authMode: 'oidc',
        patAuthEnabled: false,
        consoleUrl: 'https://open-design.ai/cloud',
        user: { id: 'u-1', email: 'eval@example.test', displayName: 'Eval User' },
        billing: { plan: 'max', balanceUsd: 100 },
      };
    }
    throw new Error(`Unexpected gatewayRequest: ${endpoint}`);
  });

  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <AccountSettings openProviders={() => {}} />
      </I18nProvider>,
    );
  });

  expect(container.querySelector('#account-tokens')).toBeNull();
  expect(hooks.request.mock.calls.some(([ep]) => String(ep).startsWith('tokens'))).toBe(false);
});

it('renders #account-tokens when patAuthEnabled is true and supports create (90d default), copy-once banner, and revoke', async () => {
  setCachedCloudDisklessMode(true);
  const copySpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

  const afterCreate = Promise.withResolvers<void>();
  let storedTokens: PersonalAccessTokenRecord[] = [];
  hooks.request.mockImplementation(async (endpoint: string, method = 'GET', body?: Record<string, unknown>) => {
    if (endpoint.startsWith('account/summary')) {
      return {
        authenticated: true,
        authMode: 'oidc',
        patAuthEnabled: true,
        consoleUrl: 'https://open-design.ai/cloud',
        user: { id: 'u-1', email: 'eval@example.test', displayName: 'Eval User' },
        activeWorkspace: { id: 'ws-1', slug: 'eval', name: 'Eval WS', role: 'owner' },
        billing: { plan: 'max', balanceUsd: 100 },
      };
    }
    if (endpoint === 'tokens' && method === 'GET') {
      if (storedTokens.length) await afterCreate.promise;
      return { tokens: storedTokens };
    }
    if (endpoint === 'tokens' && method === 'POST') {
      const created: PersonalAccessTokenRecord = {
        id: '11111111-1111-4111-8111-111111111111',
        name: String(body?.name ?? ''),
        tokenPrefix: 'om_pat_deadbeef',
        scopes: ['projects:read', 'projects:write', 'mcp:tools'],
        expiresAt: body?.expiresInDays ? '2027-03-07T00:00:00.000Z' : null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: '2026-12-07T00:00:00.000Z',
      };
      storedTokens = [created];
      return {
        ...created,
        token: 'om_pat_deadbeef_secret123456789012345678901234567890',
      };
    }
    if (endpoint.startsWith('tokens/') && method === 'DELETE') {
      storedTokens = [];
      return { ok: true };
    }
    throw new Error(`Unexpected gatewayRequest: ${method} ${endpoint}`);
  });

  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <AccountSettings openProviders={() => {}} />
      </I18nProvider>,
    );
  });
  // Flush async integration info + token list load
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const section = container.querySelector<HTMLElement>('#account-tokens');
  expect(section).not.toBeNull();
  expect(section?.textContent).toContain('No active personal access tokens yet.');

  const input = section!.querySelector<HTMLInputElement>('input[type="text"]')!;
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    setNativeValue?.call(input, 'od-eval runner');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const reload = Promise.withResolvers<{ tokens: PersonalAccessTokenRecord[] }>();
  const refresh = section!.querySelector<HTMLButtonElement>('[aria-label="Refresh tokens"]')!;
  hooks.request.mockReturnValueOnce(reload.promise);
  const calls = hooks.request.mock.calls.length;
  await act(async () => { refresh.click(); refresh.click(); });
  expect(hooks.request).toHaveBeenCalledTimes(calls + 1);
  expect(refresh.getAttribute('aria-busy')).toBe('true');
  await act(async () => reload.reject(new Error('Offline')));
  expect(refresh.disabled).toBe(false);
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Could not load personal access tokens.');
  await act(async () => refresh.click());
  expect(document.body.textContent).toContain('Tokens refreshed');

  const form = section!.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(hooks.request.mock.calls.filter(([, method]) => method === 'POST')).toHaveLength(1);

  expect(hooks.request).toHaveBeenCalledWith('tokens', 'POST', {
    name: 'od-eval runner',
    expiresInDays: 90,
  });

  const banner = section!.querySelector('[data-pat-created="true"]');
  expect(banner).not.toBeNull();
  expect(banner?.textContent).toContain('om_pat_deadbeef_secret123456789012345678901234567890');

  const copyBtn = [...banner!.querySelectorAll('button')].find(b => b.textContent?.includes('Copy token'))!;
  await act(async () => {
    copyBtn.click();
  });
  expect(copySpy).toHaveBeenCalledWith('om_pat_deadbeef_secret123456789012345678901234567890');

  expect(section!.querySelector('button[type="submit"]')?.getAttribute('aria-busy')).toBe('true');
  await act(async () => afterCreate.resolve());
  const revokeBtn = [...section!.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Revoke')!;
  await act(async () => {
    revokeBtn.click();
  });
  expect(hooks.request).toHaveBeenCalledWith(
    'tokens/11111111-1111-4111-8111-111111111111',
    'DELETE',
  );
  expect(section?.textContent).toContain('No active personal access tokens yet.');
});

it('renders the PAT description in Chinese under zh-CN locale', async () => {
  await ensureLocaleNamespaces('zh-CN', ['core', 'settings']);
  setCachedCloudDisklessMode(true);
  hooks.request.mockImplementation(async (endpoint: string) => {
    if (endpoint.startsWith('account/summary')) {
      return {
        authenticated: true,
        authMode: 'oidc',
        patAuthEnabled: true,
        consoleUrl: 'https://open-design.ai/cloud',
        user: { id: 'u-1', email: 'eval@example.test', displayName: 'Eval User' },
        activeWorkspace: { id: 'ws-1', slug: 'eval', name: 'Eval WS', role: 'owner' },
        billing: { plan: 'max', balanceUsd: 100 },
      };
    }
    if (endpoint === 'tokens') return { tokens: [] };
    throw new Error(`Unexpected gatewayRequest: ${endpoint}`);
  });

  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="zh-CN">
        <AccountSettings openProviders={() => {}} />
      </I18nProvider>,
    );
  });
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  const section = container.querySelector<HTMLElement>('#account-tokens');
  expect(section).not.toBeNull();
  expect(section?.textContent).toContain('个人访问令牌（PAT）');
  expect(section?.textContent).toContain('当 OAuth 2.1 不可用时，可使用 Bearer 令牌连接外部 MCP Agent 或评测运行器。');
  expect(section?.textContent).not.toContain('Use a Bearer token to connect external MCP Agents or evaluation runners when OAuth 2.1 is unavailable.');
});
