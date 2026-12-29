// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../shared/provider-directory';
import { studioEvents } from '../../../tracking/events.ts';
import { validProperties } from '../../../tracking/core.ts';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import * as platformHost from '../utils/platformHost';
import { gatewayRequest } from './gatewayClient';
import * as showcaseLoader from './signInShowcaseLoader';
import { resetStartEntrySession, StartEntry } from './StartEntry';
import { trackMotion } from './tracking';

vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => false }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom never reports intersections; entries count as on screen unless a test says otherwise.
class VisibleObserver {
  constructor(private readonly callback: (entries: Array<{ intersectionRatio: number }>) => void) {}
  observe() { this.callback([{ intersectionRatio: 1 }]); }
  disconnect() {}
}
globalThis.IntersectionObserver = VisibleObserver as unknown as typeof IntersectionObserver;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.mocked(trackMotion).mockClear();
  vi.mocked(gatewayRequest).mockReset();
  resetStartEntrySession();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const render = (account: AccountSummary, openAccount = vi.fn()) => {
  act(() => root.render(<I18nProvider initialLocale="zh-CN"><StartEntry account={account} trackingPage="explore" openAccount={openAccount} /></I18nProvider>));
  return openAccount;
};
const button = () => container.querySelector('button')!;
const hint = () => document.body.querySelector('[data-testid="start-entry-waiting-hint"]');
// The visitor clicks Sign in here; the account then reports the sign-in that click started.
async function startHere(waiting: Omit<AccountSummary, 'state' | 'signInEntryId'>) {
  vi.mocked(gatewayRequest).mockResolvedValueOnce({ state: 'authorizing' });
  render({ state: 'signed-out', consoleUrl: '' });
  await act(async () => { button().click(); });
  const entryId = (vi.mocked(gatewayRequest).mock.calls[0]![2] as { entryId: string }).entryId;
  const account: AccountSummary = { ...waiting, state: 'authorizing', signInEntryId: entryId };
  render(account);
  return account;
}

it.each(['browser', 'desktop'] as const)('opens hosted %s sign-in with the game deep link and the original click attribution', async host => {
  const originalUrl = window.location.href;
  const gamePath = '/agent?mode=game&game=feed-runner#preview';
  window.history.replaceState(null, '', gamePath);
  setCachedCloudDisklessMode(true);
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  vi.spyOn(platformHost, 'isDesktopApp').mockReturnValue(host === 'desktop');
  const desktopLogin = vi.spyOn(platformHost, 'startDesktopBrowserLogin').mockResolvedValue({ ok: true, mode: 'desktop-account' });
  try {
    const openAccount = render({ state: 'signed-out', consoleUrl: '' });
    await act(async () => button().click());
    const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
    if (host === 'desktop') {
      expect(desktopLogin).toHaveBeenCalledWith({ loginUrl: expect.any(String), returnTo: gamePath });
      expect(assign).not.toHaveBeenCalled();
    } else {
      expect(assign).toHaveBeenCalledTimes(1);
      expect(desktopLogin).not.toHaveBeenCalled();
    }
    const login = new URL(String(host === 'desktop' ? desktopLogin.mock.calls[0]?.[0]?.loginUrl : assign.mock.calls[0]?.[0]), window.location.origin);
    expect(login.pathname).toBe('/auth/login');
    expect(login.searchParams.get('returnTo')).toBe(gamePath);
    expect(login.searchParams.get('hook_id')).toBe('header_signin');
    expect(login.searchParams.get('entry_id')).toBe(click.entry_id);
    expect(login.searchParams.get('device_id')).toBeTruthy();
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(openAccount).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    setCachedCloudDisklessMode(null);
    window.history.replaceState(null, '', originalUrl);
  }
});

it('starts the OpenDesign sign-in in one click and stays on the current page', async () => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'authorizing' });
  const openAccount = render({ state: 'signed-out' });
  expect(button().textContent).toBe('登录');
  await act(async () => { button().click(); });
  const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
  expect(click).toMatchObject({ page_name: 'explore', area: 'header', element: 'start_sign_in', hook_id: 'header_signin', entry_id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'header_signin', entryId: click.entry_id });
  expect(openAccount).not.toHaveBeenCalled();
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
});

it('still opens Settings > Account when sign-in cannot start, where the reason is shown', async () => {
  vi.mocked(gatewayRequest).mockRejectedValue(new Error('offline'));
  const openAccount = render({ state: 'signed-out' });
  await act(async () => { button().click(); });
  expect(openAccount).toHaveBeenCalledTimes(1);
});

it('reopens the browser sign-in page instead of starting a second sign-in while one is waiting', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const entryId = 'd899471b-7d36-42ea-8512-788e2e32bd40';
  const openAccount = render({ state: 'authorizing', signInEntryId: entryId, authorizationUrl: 'https://open-design.ai/cloud/cli/activate?code=ABCD', consoleUrl: '' });
  expect(button().textContent).toBe('在浏览器中继续');
  await act(async () => { button().click(); });
  expect(gatewayRequest).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith('https://open-design.ai/cloud/cli/activate?code=ABCD', '_blank', 'noopener,noreferrer');
  expect(openAccount).not.toHaveBeenCalled();
  const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
  expect(click).toMatchObject({ page_name: 'explore', area: 'header', element: 'open_browser_signin', hook_id: 'header_signin', entry_id: entryId });
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
  open.mockRestore();
});

it('opens Settings > Account when sign-in fails as it starts, where the reason and recovery are shown', async () => {
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-out', errorCode: 'connector_unavailable', consoleUrl: '' });
  const openAccount = render({ state: 'signed-out', consoleUrl: '' });
  await act(async () => { button().click(); });
  expect(openAccount).toHaveBeenCalledTimes(1);
});

it('keeps the activation link closed once the account is finishing sign-in', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    const openAccount = render({ state: 'authorizing', syncing: true, authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('正在完成登录');
    await act(async () => { button().click(); });
    expect(open).not.toHaveBeenCalled();
    expect(openAccount).not.toHaveBeenCalled();
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
  } finally { open.mockRestore(); }
});

it('renders the trigger button directly for sidebar sizing and portals a short waiting guide', async () => {
  await startHere({
    authorizationUrl: 'https://open-design.ai/cloud/cli/activate?code=ABCD-1234',
    userCode: 'ABCD-1234',
    browserOpened: false,
    consoleUrl: '',
  });
  vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-out' });
  // Direct button child preserves `.om-app-sidebar-start-wrap > button` sizing.
  expect(container.querySelector(':scope > button')).not.toBeNull();
  // Waiting hint is portaled to document.body outside overflow:hidden sidebar containers.
  expect(container.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
  const hint = document.body.querySelector('[data-testid="start-entry-waiting-hint"]')!;
  expect(hint).not.toBeNull();
  expect(hint.textContent).toContain('去浏览器确认登录');
  expect(hint.textContent).toContain('浏览器未打开');
  // Only the instruction, reopen and cancel: the code and link copy stay in Settings > Account.
  expect(hint.textContent).not.toContain('ABCD-1234');
  expect(Array.from(hint.querySelectorAll('button')).map(btn => btn.textContent)).toEqual(['取消']);
  const reopenLink = hint.querySelector('a')!;
  expect(reopenLink.getAttribute('href')).toBe('https://open-design.ai/cloud/cli/activate?code=ABCD-1234');

  const cancelBtn = Array.from(hint.querySelectorAll('button')).find(btn => btn.textContent === '取消')!;
  await act(async () => { cancelBtn.click(); });
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/cancel', 'POST');
});

it('tells the visitor to approve on the opened page and counts the guide once per sign-in', async () => {
  const waiting = await startHere({ authorizationUrl: 'https://open-design.ai/activate', browserOpened: true, consoleUrl: '' });
  render(waiting);
  const hint = document.body.querySelector('[data-testid="start-entry-waiting-hint"]')!;
  expect(hint.textContent).toContain('在打开的网页上点击「确认」，然后回到这里。');
  const views = vi.mocked(trackMotion).mock.calls.filter(([event]) => event === 'surface_view').map(([, fields]) => fields as Record<string, unknown>);
  expect(views).toHaveLength(1);
  expect(views[0]).toMatchObject({ area: 'account', element: 'guide', offer_kind: 'sign_in', hook_id: 'header_signin', entry_id: waiting.signInEntryId });
  expect(validProperties(studioEvents, 'surface_view', views[0]!)).toBe(true);
});

it('keeps the guide closed for an entry clipped off screen, such as the collapsed sidebar', async () => {
  let report: ((entries: Array<{ intersectionRatio: number }>) => void) | undefined;
  const previous = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback: (entries: Array<{ intersectionRatio: number }>) => void) { report = callback; }
    observe() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  try {
    await startHere({ authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
    await act(async () => { report!([{ intersectionRatio: 0 }]); });
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).toBeNull();
    await act(async () => { report!([{ intersectionRatio: 1 }]); });
    expect(document.body.querySelector('[data-testid="start-entry-waiting-hint"]')).not.toBeNull();
  } finally {
    globalThis.IntersectionObserver = previous;
  }
});

it('keeps the guide closed for a sign-in that was already waiting when the page opened, until the visitor clicks', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    // Started on the launch screen, by an agent card, publish or upgrade, or before a reload: the visitor clicked nothing here.
    render({ state: 'authorizing', signInEntryId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f', authorizationUrl: 'https://open-design.ai/activate', browserOpened: true, consoleUrl: '' });
    expect(button().textContent).toBe('在浏览器中继续');
    expect(hint()).toBeNull();
    expect(vi.mocked(trackMotion).mock.calls.some(([event]) => event === 'surface_view')).toBe(false);
    // Clicking Continue in browser makes it this entry's sign-in: the guide now explains what to do.
    await act(async () => { button().click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(hint()).not.toBeNull();
  } finally { open.mockRestore(); }
});

it('guides a sign-in that was already running elsewhere when the visitor clicks Sign in', async () => {
  vi.mocked(gatewayRequest).mockResolvedValueOnce({ state: 'authorizing', signInEntryId: '1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b', authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
  render({ state: 'signed-out', consoleUrl: '' });
  await act(async () => { button().click(); });
  render({ state: 'authorizing', signInEntryId: '1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b', authorizationUrl: 'https://open-design.ai/activate', consoleUrl: '' });
  expect(hint()).not.toBeNull();
});

it('warms the embedded showcase on idle, hover, focus and pointer down without starting login', () => {
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.dataset.embeddedAuth = '1';
  document.head.append(meta);
  const warm = vi.spyOn(showcaseLoader, 'prefetchShowcase').mockImplementation(() => {});
  const idle = vi.fn(() => 1);
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  vi.spyOn(platformHost, 'isDesktopApp').mockReturnValue(false);
  try {
    render({ state: 'signed-out', consoleUrl: '' });
    expect(idle).toHaveBeenCalledWith(warm);
    act(() => { button().dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); });
    expect(warm).toHaveBeenCalledTimes(1);
    act(() => button().focus());
    expect(warm).toHaveBeenCalledTimes(2);
    act(() => { button().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    expect(warm).toHaveBeenCalledTimes(3);
    expect(gatewayRequest).not.toHaveBeenCalled();
  } finally {
    act(() => root.render(null));
    meta.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps the keyboard trigger focusable while opening hosted sign-in', async () => {
  const popup = await import('../utils/hostedPopup');
  const login = await import('./accountLogin');
  const pending = Promise.withResolvers<undefined>();
  vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://id.example.test');
  vi.spyOn(login, 'startAccountLogin').mockReturnValue(pending.promise);
  try {
    render({ state: 'signed-out' });
    const trigger = button();
    trigger.focus();
    await act(async () => trigger.click());
    expect(trigger.disabled).toBe(false);
    expect(document.activeElement).toBe(trigger);
    await act(async () => trigger.click());
    expect(login.startAccountLogin).toHaveBeenCalledOnce();
  } finally {
    await act(async () => pending.resolve(undefined));
    vi.restoreAllMocks();
  }
});
