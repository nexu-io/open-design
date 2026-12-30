// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { buildCloudIntegrationInfo } from '../../../shared/integration';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ConnectionDialog } from './ConnectionDialog';

vi.mock('./StudioHost', () => ({ useMvpEditor: () => true }));
vi.mock('./TemplateLibraryDialog', () => ({ TemplateLibraryDialog: () => <div>Template library fixture</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const info = { name: 'OpenMotion', version: '1.2.3', previewUrl: 'http://127.0.0.1:4567', dataDirectory: '/fixture/data',
  transport: { type: 'stdio', command: 'node', args: ['/fixture/mcp.ts'], cwd: '/fixture', env: { APP_DATA_DIR: '/fixture/data' } }, tools: [] };
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.restoreAllMocks(); vi.unstubAllGlobals(); setCachedCloudDisklessMode(null); });
async function mount(section: 'setup' | 'templates' = 'setup') {
  const container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  const close = vi.fn();
  await act(async () => root!.render(<I18nProvider initialLocale="en"><ConnectionDialog open section={section} busy={false} error="" onClose={close} onOpen={() => {}} /></I18nProvider>));
  return close;
}
function button(name: string) { return [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => (node.getAttribute('aria-label') || node.textContent?.trim()) === name)!; }

it('opens connection setup in the MVP and copies public installation instructions', async () => {
  const fetcher = vi.fn(async () => Response.json(info)); vi.stubGlobal('fetch', fetcher);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const close = await mount();
  expect(document.querySelector('[role=dialog]')?.textContent).toContain('Connect Agent');
  expect(document.body.textContent).not.toContain('Template library fixture');
  expect(document.body.textContent).toContain('Workspace reachable');
  await act(async () => button('Copy connection instruction').click());
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('https://github.com/nexu-io/openmotion#quick-start'));
  expect(document.querySelector('[role=status]')?.textContent).toContain('Copied to clipboard');
  expect(document.querySelector('.om-agent-connection [role=status]')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('/motion-api/integration');
  await act(async () => button('Close').click()); expect(close).toHaveBeenCalledOnce();
});

it('falls back from account discovery to the public cloud connection guide for guests', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'openmotion');
  setCachedCloudDisklessMode(true);
  const cloudInfo = buildCloudIntegrationInfo({
    publicOrigin: 'https://studio.example.com', version: '1.2.3', authMode: 'oidc', tools: [],
  });
  const fetcher = vi.fn(async (url: string) => url === '/connect/integration'
    ? Response.json(cloudInfo) : new Response('', { status: 401 }));
  vi.stubGlobal('fetch', fetcher);
  await mount();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/motion-api/account/integration', '/motion-api/integration', '/connect/integration',
  ]);
  expect(document.body.textContent).toContain('Workspace reachable');
});

it('keeps template browsing separate from connection setup', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  await mount('templates'); expect(document.body.textContent).toBe('Template library fixture'); expect(fetcher).not.toHaveBeenCalled();
});

it.each(['', '/studio', '/studio/_api/site'])('shows and copies the advertised OpenGame endpoint with prefix "%s"', async apiPrefix => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  const integration = buildCloudIntegrationInfo({
    product: 'opengame', publicOrigin: 'https://game.example.test', version: '1.2.3', authMode: 'oidc', tools: [],
  });
  const fetcher = vi.fn(async (_url: string) => Response.json(integration));
  vi.stubGlobal('fetch', fetcher);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  if (apiPrefix) {
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: 'https://design.example.test', pagePrefix: '/studio', apiPrefix, authPrefix: '/studio', assetPrefix: '/assets',
    }));
  }
  resetPublicBaseCache();
  try {
    await mount();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Workspace reachable');
    expect(fetcher.mock.calls[0][0]).toBe('/motion-api/account/integration');
    expect(document.querySelector('.om-settings-tags .om-badge')?.textContent).toBe('https://game.example.test/mcp');
    await act(async () => button('Copy connection instruction').click());
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('https://game.example.test/mcp'));
  } finally {
    document.head.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
  }
});

it('keeps the header refresh visible and busy while replacing the workspace configuration', async () => {
  const refresh = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(info)).mockReturnValueOnce(refresh.promise);
  vi.stubGlobal('fetch', fetcher);
  await mount();
  const buttonBeforeRefresh = button('Refresh status');
  await act(async () => { buttonBeforeRefresh.click(); buttonBeforeRefresh.click(); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(button('Refresh status')).toBe(buttonBeforeRefresh);
  expect(buttonBeforeRefresh.disabled).toBe(true);
  expect(buttonBeforeRefresh.getAttribute('aria-busy')).toBe('true');
  expect(buttonBeforeRefresh.querySelector('[data-slot="button-spinner"]')).toBeTruthy();
  expect(document.body.textContent).not.toContain('Workspace reachable');
  expect(document.querySelector('a[download]')).toBeNull();
  await act(async () => refresh.resolve(Response.json({ ...info, version: '1.2.4' })));
  expect(document.body.textContent).toContain('Workspace reachable · v1.2.4');
  expect(button('Refresh status').disabled).toBe(false);
  expect(button('Refresh status').hasAttribute('aria-busy')).toBe(false);
});

it('locks manual setup retry until discovery settles and allows another attempt after failure', async () => {
  const retryRead = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  await mount();
  fetcher.mockClear().mockReturnValueOnce(retryRead.promise);
  const retry = button('Retry');
  await act(async () => { retry.click(); retry.click(); });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(button('Refresh status')).toBeUndefined();
  expect(retry.disabled).toBe(true);
  expect(retry.getAttribute('aria-busy')).toBe('true');
  expect(retry.querySelector('[data-slot="button-spinner"]')).toBeTruthy();

  await act(async () => retryRead.reject(new Error('Offline')));
  expect(button('Retry').disabled).toBe(false);
  expect(button('Retry').hasAttribute('aria-busy')).toBe(false);
  fetcher.mockResolvedValueOnce(Response.json(info));
  await act(async () => button('Retry').click());
  expect(button('Retry')).toBeUndefined();
  expect(document.body.textContent).toContain('Workspace reachable');
});

it('recovers from an unavailable integration without showing stale configuration', async () => {
  let fail = true;
  vi.stubGlobal('fetch', vi.fn(async () => fail ? Response.json({}, { status: 503 }) : Response.json(info)));
  await mount(); expect(document.querySelector('[role=alert]')?.textContent).toContain('Could not reach this workspace');
  expect(button('Copy connection instruction').disabled).toBe(false);
  expect(document.querySelector('a[download]')).toBeNull();
  expect(document.querySelector('pre')?.textContent).not.toContain('/fixture');
  fail = false; await act(async () => button('Retry').click());
  expect(button('Copy connection instruction')).toBeTruthy();
  fail = true; await act(async () => button('Refresh status').click());
  expect(button('Copy connection instruction').disabled).toBe(false);
  expect(document.querySelector('a[download]')).toBeNull();
});

it('updates manual setup with the selected client and explains unsupported cloud access', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(info)));
  await mount();
  const select = async (name: string) => {
    await act(async () => document.querySelector<HTMLButtonElement>('[role=combobox]')!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role=option]')].find(node => node.textContent?.includes(name))!;
    expect(option).toBeTruthy();
    await act(async () => option.click());
  };
  await select('Claude Code');
  expect(document.querySelector('.om-agent-connection')?.textContent).toContain('connect OpenMotion in Claude Code');
  expect(document.querySelector('a[download]')?.getAttribute('href')).toBe('/connect/config?host=claude');
  expect(document.querySelector('details pre')?.textContent).toContain('claude mcp add');
  await select('ChatGPT');
  expect(document.body.textContent).toContain('HTTPS required for ChatGPT Cloud');
  expect(button('Copy connection instruction')).toBeUndefined();
  expect(document.querySelector('a[download]')).toBeNull();
});
