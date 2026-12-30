// @vitest-environment happy-dom
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { TvStudioAuthRequiredMessage, TvStudioDraftMessage, TvStudioRouteMessage } from '../../../packages/opentv-contracts';
import { TvStudioPage } from './TvStudioPage';
import { UnsentContent } from './unsentContent';
import { recordAuthReturnExpectation } from './authRecoveryStore';
import { setPrivateSwrIdentity } from './swrCache';
import { localCanvas } from '../super-agent/canvasSession';

const workspace = { id: 'first', effectiveWriteAccess: 'read_only' };
let mockAccount: Record<string, unknown> = { activeWorkspace: workspace };
const runtimes = [{ status: 'online', agents: [{ models: [{ id: 'test/model', label: 'Model' }] }] }];
vi.mock('./useAgentRuntimes', () => ({ useAgentRuntimes: () => ({ data: { runtimes } }) }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: mockAccount }) }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ locale: 'en', t: (s: string) => s }) }));
vi.mock('./authRecoveryStore', () => ({ recordAuthReturnExpectation: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function reportFrameMessage(
  frame: HTMLIFrameElement,
  data: TvStudioRouteMessage | TvStudioDraftMessage | (TvStudioAuthRequiredMessage & { hookId?: string }) | { type: 'opentv:host-ready' },
  source = frame.contentWindow,
  origin = window.location.origin,
) {
  const host = frame.ownerDocument.defaultView!;
  host.dispatchEvent(new MessageEvent('message', { source, origin, data }));
}

it('keeps frame controls host-owned on load, history traversal, workspace switch and auth return', async () => {
  const container = document.createElement('div');
  const set = HTMLIFrameElement.prototype.setAttribute;
  vi.spyOn(HTMLIFrameElement.prototype, 'setAttribute').mockImplementation(function (this: HTMLIFrameElement, key, value) {
    set.call(this, key === 'src' ? 'data-src' : key, value);
  });
  const send = vi.fn();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ postMessage: send } as unknown as Window);
  document.body.append(container);
  const root = createRoot(container);
  const change = vi.fn();
  const render = (subPath: string, active = true) => act(async () => {
    root.render(<TvStudioPage active={active} subPath={subPath} onSubPathChange={change} />);
  });
  const featured = '/featured?template=%E4%B8%AD%26%3F';
  const remake = '/remake?session=s&run=r';
  const forged = '&workspaceId=other&effectiveWriteAccess=writable&embed=evil&pane=1&returnTo=https://example.test';
  try {
    setPrivateSwrIdentity({ userId: 'alice', workspaceId: 'first' });
    localCanvas('cloud:alice:first|3', 'old-chat', {
      positions: [], edges: [], editor: { projectId: 'old-home', workspaceId: 'first', canvasId: 'c' },
    });
    await render(featured + forged);
    const frame = container.querySelector('iframe')!;
    const initial = new URL(frame.dataset.src!, window.location.origin);
    expect(initial.pathname).toBe('/opentv-app/featured');
    expect(initial.searchParams.get('template')).toBe('中&?');
    expect(initial.searchParams.get('workspaceId')).toBe('first');
    expect(initial.searchParams.get('embed')).toBe('studio');
    for (const key of ['effectiveWriteAccess', 'pane', 'returnTo']) expect(initial.searchParams.has(key)).toBe(false);
    const target = frame.contentWindow!;
    for (const path of [remake, featured, remake]) {
      await render(path);
      expect(frame.dataset.src).toBe(initial.pathname + initial.search);
      expect(send).toHaveBeenLastCalledWith({ type: 'opentv:navigate', path }, window.location.origin);
    }
    reportFrameMessage(frame, { type: 'opentv:host-ready' });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:host-sync', agentModels: [{ id: 'test/model', label: 'Model', provider: 'test' }],
      defaultAgentModelId: 'test/model', workspaceId: 'first', effectiveWriteAccess: 'read_only',
      homeCanvasProjectIds: ['old-home'],
    }), window.location.origin);
    await render(remake, false);
    const expectVisibility = (visible: boolean) => expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'opentv:host-sync', visible }), window.location.origin,
    );
    expectVisibility(false);
    send.mockClear();
    frame.dispatchEvent(new Event('load'));
    expectVisibility(false);
    send.mockClear();
    await render(remake);
    expectVisibility(true);
    expect(container.querySelector('iframe')).toBe(frame);
    const message: TvStudioRouteMessage = { type: 'opentv:route', path: featured + forged };
    reportFrameMessage(frame, message, window);
    reportFrameMessage(frame, message, target, 'https://example.test');
    expect(change).not.toHaveBeenCalled();
    reportFrameMessage(frame, message);
    expect(change).toHaveBeenCalledWith(featured);
    await render(featured);
    workspace.id = 'second';
    await render(featured);
    expect(change).toHaveBeenLastCalledWith(null);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      type: 'opentv:host-sync', workspaceId: 'second', effectiveWriteAccess: 'read_only',
      homeCanvasProjectIds: [],
    }), window.location.origin);
    expect(send).toHaveBeenLastCalledWith({ type: 'opentv:navigate', path: '/' }, window.location.origin);
    const base = createPublicBase({
      origin: window.location.origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game/build',
    })!;
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
    resetPublicBaseCache();
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    reportFrameMessage(frame, { type: 'opentv:auth-required', returnPath: remake + forged });
    const login = new URL(String(assign.mock.calls[0][0]), window.location.origin);
    expect(login.pathname).toBe('/studio/_api/game/auth/login');
    expect(login.searchParams.get('returnTo')).toBe('/studios/tv' + remake);
    expect(recordAuthReturnExpectation).toHaveBeenCalledTimes(1);
    expect(recordAuthReturnExpectation).toHaveBeenCalledWith({
      returnTo: '/studios/tv' + remake, entryType: 'tv', hookId: 'session_expired_401',
    });
  } finally {
    mockAccount = { activeWorkspace: workspace };
    await act(async () => root.unmount());
    setPrivateSwrIdentity(null);
    container.remove();
    document.head.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
    vi.restoreAllMocks();
  }
});

it('mounts the authentic OpenTV Home iframe in guest=1 mode when signed out and forwards auth-required actions', async () => {
  mockAccount = { state: 'signed-out' };
  const container = document.createElement('div');
  const set = HTMLIFrameElement.prototype.setAttribute;
  vi.spyOn(HTMLIFrameElement.prototype, 'setAttribute').mockImplementation(function (this: HTMLIFrameElement, key, value) {
    set.call(this, key === 'src' ? 'data-src' : key, value);
  });
  const send = vi.fn();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({ postMessage: send } as unknown as Window);
  document.body.append(container);
  const root = createRoot(container);
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    await act(async () => {
      root.render(<TvStudioPage active subPath="/featured" />);
    });
    const frame = container.querySelector('iframe')!;
    expect(frame).not.toBeNull();
    const initial = new URL(frame.dataset.src!, window.location.origin);
    expect(initial.pathname).toBe('/opentv-app/featured');
    expect(initial.searchParams.get('guest')).toBe('1');
    expect(initial.searchParams.get('embed')).toBe('studio');
    expect(initial.searchParams.has('workspaceId')).toBe(false);

    reportFrameMessage(frame, { type: 'opentv:host-ready' });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'opentv:host-sync',
      guest: true,
    }), window.location.origin);

    reportFrameMessage(frame, {
      type: 'opentv:auth-required', returnPath: '/featured?template=tpl-short-drama-9x16', hookId: 'template_use',
    });
    expect(assign).toHaveBeenCalledTimes(1);
    const loginUrl = new URL(String(assign.mock.calls[0][0]), window.location.origin);
    expect(loginUrl.searchParams.get('returnTo')).toBe('/studios/tv/featured?template=tpl-short-drama-9x16');
    expect(recordAuthReturnExpectation).toHaveBeenLastCalledWith({
      returnTo: '/studios/tv/featured?template=tpl-short-drama-9x16',
      entryType: 'tv',
      hookId: 'template_use',
    });
  } finally {
    mockAccount = { activeWorkspace: workspace };
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  }
});

it('counts unsent content reported by its own frame before sign-out', async () => {
  const container = document.createElement('div');
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(() => {});
  const frameWindow = { postMessage: vi.fn() } as unknown as Window;
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(frameWindow);
  document.body.append(container);
  const root = createRoot(container);
  const checks = new Set<() => boolean>();
  const unsent = () => [...checks].some(check => check());
  try {
    await act(async () => root.render(
      <UnsentContent.Provider value={{ checks, request: vi.fn() }}><TvStudioPage active /></UnsentContent.Provider>,
    ));
    const frame = container.querySelector('iframe')!;
    const report = (source: 'home' | 'adapt', value: boolean, from: Window | null = frameWindow, origin?: string) =>
      reportFrameMessage(frame, { type: 'opentv:draft', source, unsent: value }, from, origin);
    expect(unsent()).toBe(false);
    report('home', true, window);
    report('home', true, frameWindow, 'https://example.test');
    expect(unsent()).toBe(false);
    report('home', true);
    report('adapt', true);
    report('home', false);
    expect(unsent()).toBe(true);
    report('adapt', false);
    expect(unsent()).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  }
});
