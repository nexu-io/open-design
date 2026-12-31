// @vitest-environment happy-dom
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage } from '../utils/safeStorage';
import { captureLandingAttribution } from '../../../tracking/browser-attribution';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../shared/provider-directory';
import { I18nProvider, type Locale } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import * as landing from '../super-agent/landingHomeHandoff';
import { useLandingHomeHandoff } from '../super-agent/useLandingHomeHandoff';
import { fetchAccountSummary, readHostedAccountSummary, resetAccountSummaryCacheForTest, syncHostedActiveWorkspace, useAccountSummary } from './AccountSettings';
import { AccountSettings } from './AccountSettingsPanel';
import { getHostedSubscriptionAccount, setHostedSubscriptionAccount } from './accountOffer';
import { notifyRuntimesChanged, resetAgentRuntimesCacheForTest, useAgentRuntimes } from './useAgentRuntimes';
import { openPlansDialogWith } from './upgradeRouting';
import { resetOdSilentSignInAfterSignIn } from './odSilentSignIn';
import { clearActiveTemplateAttribution, readActiveTemplateAttribution, rememberActiveTemplateAttribution, setPendingAttribution } from './entitlementAttribution';
import { GITHUB_REPOSITORY } from './githubRepository';
import { notifyProvidersChanged } from './useProviderDirectory';
import { trackMotion, isBrowserTrackingSuppressed } from './tracking';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { consumeBillingReturn } from './billingReturn';
import { armGuestStudioAutoSubmit, clearAuthPendingDraft, hasPendingGuestStudioAutoSubmit, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { clearUpgradeIntent, peekUpgradeIntent, resetUpgradeIntent, saveUpgradeIntent } from './upgradeIntent';
import { getPrivateSwrIdentity, readSwrCache, setPrivateSwrIdentity, setSwrCacheEnabledForTests, writeSwrCache } from './swrCache';

const hooks = vi.hoisted(() => ({ account: undefined as unknown, request: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: vi.fn(() => true) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; vi.clearAllMocks(); });

const activation = 'https://open-design.ai/activate?code=TEST-123';
async function open(account: Partial<AccountSummary>, locale: Locale = 'en', section: 'account' | 'subscription' = 'account') {
  if (root) {
    act(() => root!.unmount());
    root = undefined;
  }
  hooks.account = { consoleUrl: 'https://open-design.ai/cloud', ...account };
  hooks.request.mockImplementation(async () => hooks.account);
  const container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  await act(async () => root!.render(<I18nProvider initialLocale={locale}><AccountSettings subscription={section === 'subscription'} openProviders={() => {}} /></I18nProvider>));
  return container;
}
const button = (container: HTMLElement, label: string) => [...container.querySelectorAll<HTMLElement>('.om-settings-actions :is(button, a)')].find(item => item.textContent === label);
const actions = (container: HTMLElement) => [...container.querySelectorAll('.om-settings-actions :is(button, a)')].map(item => item.textContent);
const uuid = /^[0-9a-f-]{36}$/;

it.each([false, true])('opens hosted sign-in from the Account offer with tracking suppressed=%s', async suppressed => {
  vi.mocked(isBrowserTrackingSuppressed).mockReturnValue(suppressed);
  const originalUrl = window.location.href;
  const returnTo = '/settings/account?entry=provider#models';
  const entryId = crypto.randomUUID();
  window.history.replaceState(null, '', returnTo);
  setCachedCloudDisklessMode(true);
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    const page = await open({ state: 'signed-out' });
    setPendingAttribution('sign_in', 'studio_generate', entryId);
    await act(async () => button(page, 'Sign in now')!.click());
    expect(assign).toHaveBeenCalledTimes(1);
    const login = new URL(String(assign.mock.calls[0]?.[0]), window.location.origin);
    expect(login.pathname).toBe('/auth/login');
    expect(Object.fromEntries(login.searchParams)).toEqual({
      returnTo, surface: 'cloud_web',
      ...(suppressed ? { tracking: 'off' } : { hook_id: 'onboarding_signin', entry_id: entryId, journey_id: entryId, device_id: expect.stringMatching(uuid) }),
    });
    expect(hooks.request.mock.calls.every(([, method]) => method !== 'POST')).toBe(true);
  } finally {
    vi.mocked(isBrowserTrackingSuppressed).mockReturnValue(true);
    assign.mockRestore();
    setCachedCloudDisklessMode(null);
    window.history.replaceState(null, '', originalUrl);
  }
});

it('leaves the activation page to the browser and leads with the link only when the browser did not open', async () => {
  let page = await open({ state: 'authorizing', authorizationUrl: activation, userCode: 'TEST-123', browserOpened: true });
  expect(page.querySelector('[role=status]')?.textContent).toBe('Waiting for browser authorization…TEST-123');
  expect(page.querySelector('[data-account-auth-url]')?.textContent).toBe(activation);
  const fallback = button(page, 'Continue in browser') as HTMLAnchorElement;
  expect(fallback.href).toBe(activation); expect(fallback.hasAttribute('data-primary')).toBe(false);
  expect(actions(page)).toEqual(['Continue in browser', 'Copy sign-in link', 'Cancel']);
  act(() => root!.unmount()); document.body.innerHTML = '';
  page = await open({ state: 'authorizing', authorizationUrl: activation, userCode: 'TEST-123', browserOpened: false });
  expect(button(page, 'Continue in browser')?.hasAttribute('data-primary')).toBe(true);
  expect(page.querySelectorAll(`a[href="${activation}"]`)).toHaveLength(1);
});

it('refreshes a pending sign-in on return and keeps using the original authorization', async () => {
  const page = await open({ state: 'authorizing', authorizationUrl: activation });
  hooks.request.mockClear();
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(hooks.request.mock.calls).toEqual([['settings/account']]);
  expect((button(page, 'Continue in browser') as HTMLAnchorElement).href).toBe(activation);

  hooks.account = { state: 'signed-in', plan: 'free', consoleUrl: '' };
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(button(page, 'Continue in browser')).toBeUndefined();
  expect(page.textContent).toContain('Connected to OpenDesign');
  hooks.request.mockClear();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(hooks.request).not.toHaveBeenCalled();
});

it('copies the authorization link with verified success feedback and reports an error if clipboard copy fails', async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  let page = await open({ state: 'authorizing', authorizationUrl: activation, userCode: 'TEST-123', browserOpened: true });
  expect(page.querySelector('[data-account-auth-url]')?.textContent).toBe(activation);
  await act(async () => button(page, 'Copy sign-in link')!.click());
  expect(writeText).toHaveBeenCalledWith(activation);
  expect(button(page, 'Sign-in link copied')).toBeTruthy();
  expect(document.body.textContent).toContain('Sign-in link copied');

  // When both Clipboard API and execCommand fail, do not enter the copied state or show a false success toast.
  act(() => root!.unmount()); document.body.innerHTML = '';
  writeText.mockRejectedValueOnce(new Error('denied'));
  const execCommand = vi.fn(() => false);
  const originalExecCommand = document.execCommand;
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
  try {
    page = await open({ state: 'authorizing', authorizationUrl: activation, userCode: 'TEST-123', browserOpened: true });
    await act(async () => button(page, 'Copy sign-in link')!.click());
    expect(button(page, 'Sign-in link copied')).toBeUndefined();
    expect(button(page, 'Copy sign-in link')).toBeTruthy();
    expect(document.body.textContent).toContain('Could not copy. Select and copy the text manually.');
  } finally {
    Object.defineProperty(document, 'execCommand', { value: originalExecCommand, configurable: true });
  }
});

it('says it is connecting until the link exists, then syncing with nothing left to click', async () => {
  let page = await open({ state: 'authorizing' }, 'zh-CN');
  expect(page.querySelector('[role=status]')?.textContent).toBe('正在连接 OpenDesign，请稍候…');
  expect(page.textContent).not.toMatch(/组件|下载/);
  expect(actions(page)).toEqual(['取消']);
  act(() => root!.unmount()); document.body.innerHTML = '';
  page = await open({ state: 'authorizing', syncing: true, browserOpened: true }, 'zh-CN');
  expect(page.querySelector('[role=status]')?.textContent).toBe('已授权，正在同步账户信息…');
  expect(page.querySelector('.om-account-summary h2')?.textContent).toBe('正在完成登录');
  expect(actions(page)).toEqual(['取消']); expect((button(page, '取消') as HTMLButtonElement).disabled).toBe(true);
});

it('explains a missing sign-in component, offers Retry and a copyable command that installs it where the service looks', async () => {
  const command = "npm install --prefix '/opt/openmotion/data/account/runtime' --ignore-scripts @powerformer/vela-cli@0.1.13";
  const writeText = vi.fn(async () => {}); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const page = await open({ state: 'signed-out', errorCode: 'connector_unavailable', connectorInstall: { command },
    error: "OpenMotion couldn't find npm to set up the OpenDesign sign-in component. Run this command in a terminal, then select Retry:" }, 'zh-CN');
  expect(page.querySelector('[role=alert]')?.textContent).toBe('OpenMotion 找不到 npm，无法安装 OpenDesign 登录组件。请在终端运行下面的命令，然后点「重试」：');
  expect(page.querySelector('.om-account-summary .om-code-block')?.textContent).toBe(command);
  expect(actions(page)).toEqual(['重试', '复制口令']);
  await act(async () => button(page, '复制口令')!.click());
  expect(writeText).toHaveBeenCalledWith(command);
  await act(async () => button(page, '重试')!.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'settings_signin', entryId: expect.any(String) });
});

it('offers a retry after a connection failure, and sign-in again with a feedback link after rejected credentials', async () => {
  let page = await open({ state: 'signed-out', errorCode: 'setup_failed', error: "Can't connect to OpenDesign right now. Check your network and try again." });
  expect(actions(page)).toEqual(['Retry']); expect(page.querySelector('[role=alert]')?.textContent).toContain("Can't connect to OpenDesign");
  await act(async () => button(page, 'Retry')!.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'settings_signin', entryId: expect.any(String) });
  act(() => root!.unmount()); document.body.innerHTML = '';
  page = await open({ state: 'signed-out', errorCode: 'credentials_rejected', error: 'Account credentials could not be verified. Sign in again, and contact us if this keeps happening.' });
  expect(actions(page)).toEqual(['Sign in again', 'Report an issue']);
  expect((button(page, 'Report an issue') as HTMLAnchorElement).href).toBe(`${GITHUB_REPOSITORY}/issues/new/choose`);
  act(() => root!.unmount()); document.body.innerHTML = '';
  page = await open({ state: 'signed-out', errorCode: 'authorization_expired', error: 'Browser authorization expired or was cancelled. Sign in again.' });
  expect(actions(page)).toEqual(['Sign in again']);
});

it('shows the account email once, under the name only when the account has a different one', async () => {
  const identity = async (user: AccountSummary['user']) => {
    const page = await open({ state: 'signed-in', user, plan: 'pro', balance: '1.00' });
    const result = [page.querySelector('.om-account-identity h1')?.textContent, page.querySelector('.om-account-identity p')?.textContent];
    act(() => root!.unmount()); document.body.innerHTML = '';
    return result;
  };
  expect(await identity({ email: 'ada@example.test' })).toEqual(['ada@example.test', 'Your creative workspace, connected.']);
  expect(await identity({ name: 'Ada@Example.test', email: 'ada@example.test' })).toEqual(['ada@example.test', 'Your creative workspace, connected.']);
  expect(await identity({ name: 'Ada', email: 'ada@example.test' })).toEqual(['Ada', 'ada@example.test']);
});

it.each(['0.00', '4.00'])('announces a checkout plan change with a resulting balance of %s', async balance => {
  const page = await open({ state: 'signed-in', plan: 'go', balance: '0.00' }, 'en', 'subscription');
  const original = hooks.account;
  hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { opened: true } : hooks.account);
  hooks.request.mockClear();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(hooks.request).not.toHaveBeenCalled();
  await act(async () => page.querySelector<HTMLButtonElement>('.om-settings-section button.om-button')!.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'settings_subscription', entryId: expect.any(String) });
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  hooks.account = { ...original as AccountSummary, plan: 'plus', balance };
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(dispatch.mock.calls.filter(([event]) => event.type === 'motion:account-changed')).toHaveLength(1);
  dispatch.mockRestore();
  const billingReads = () => hooks.request.mock.calls.filter(([route]) => route === 'settings/account?refresh=true').length;
  expect(billingReads()).toBe(1);
  expect(page.querySelector('[data-guide="upgrade"]')).toBeNull();
  expect(page.querySelector('.om-account-metrics')?.textContent).toContain('Plus');
  expect(notifyProvidersChanged).toHaveBeenCalledTimes(1);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(billingReads()).toBe(1);
});

it('shows the available balance with two decimals on Subscription & usage', async () => {
  const page = await open({ state: 'signed-in', user: { email: 'ada@example.test' }, plan: 'plus', balance: '75.0000' }, 'en', 'subscription');
  const metrics = page.querySelector('.om-account-metrics')?.textContent ?? '';
  expect(metrics).toContain('$75.00');
  expect(metrics).not.toContain('$75.0000');
});

it('explains that account models still work when the plan and balance cannot be read', async () => {
  const page = await open({ state: 'signed-in', user: { email: 'ada@example.test' }, billingUnavailable: true }, 'zh-CN', 'subscription');
  expect(page.textContent).toContain('暂时无法读取订阅和余额。账户模型不受影响，可以照常使用。');
});

it('asks the local service to open the subscription page in the system browser, and opens it itself only as a fallback', async () => {
  const page = await open({ state: 'signed-in', user: { email: 'ada@example.test' }, plan: 'plus', balance: '12.00' }, 'en', 'subscription');
  const manage = page.querySelector<HTMLButtonElement>('.om-settings-section button.om-button')!;
  expect(manage.textContent).toBe('Manage subscription');
  expect(page.querySelector('.om-settings-section a')).toBeNull();
  const popup = vi.spyOn(window, 'open').mockReturnValue(null);
  const handoff = 'https://open-design.ai/cloud/login?intentId=intent-1';
  hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { url: handoff, opened: true } : hooks.account);
  await act(async () => manage.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'settings_subscription', entryId: expect.any(String) });
  expect(popup).not.toHaveBeenCalled();
  const fallback = { opener: window as Window | null };
  popup.mockReturnValue(fallback as unknown as Window);
  hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { url: handoff, opened: false } : hooks.account);
  await act(async () => manage.click());
  expect(popup).toHaveBeenCalledWith(handoff, '_blank'); expect(fallback.opener).toBeNull();
  expect(page.querySelector('.om-settings-section a')).toBeNull();
  popup.mockReturnValue(null);
  await act(async () => manage.click());
  const link = page.querySelector<HTMLAnchorElement>('.om-settings-section > a.om-button')!;
  expect(link.textContent).toBe('Continue in browser'); expect(link.href).toBe(handoff); expect(link.target).toBe('_blank');
  await act(async () => link.click());
  expect(page.querySelector('.om-settings-section a')).toBeNull();
  hooks.request.mockImplementation(async (route: string) => { if (route === 'settings/account/subscription') throw new Error('offline'); return hooks.account; });
  await act(async () => manage.click());
  expect(document.body.textContent).toContain("Couldn't open your browser. Try again.");
  popup.mockRestore();
});

it('replaces missing billing metrics with a dashboard link on 403 and restores them on retry', async () => {
  const page = await open({ state: 'signed-in', billingUnavailable: true, billingError: { status: 403 } }, 'zh-CN', 'subscription');
  expect(page.textContent).toContain('账单服务拒绝了本次查询');
  expect(page.querySelector('.om-account-metrics')).toBeNull();
  expect([...page.querySelectorAll('.om-settings-section button.om-button')].some(item => item.textContent === '管理订阅')).toBe(true);
  hooks.account = { state: 'signed-in', plan: 'pro', balance: '0.00', consoleUrl: 'https://open-design.ai/cloud' };
  await act(async () => page.querySelector<HTMLButtonElement>('button[aria-busy]')!.click());
  expect(page.querySelector('.om-account-metrics')?.textContent).toContain('$0.00');
  expect(page.textContent).not.toContain('账单服务拒绝了本次查询');
});

it.each(['free', 'go'])('omits the retired settings upgrade card for signed-in %s plan accounts', async plan => {
  const page = await open({ state: 'signed-out' });
  const offer = () => page.querySelector<HTMLElement>('section[data-guide="upgrade"]');
  expect(actions(page)).toEqual(['Sign in now']);
  expect(offer()).toBeNull();
  await act(async () => button(page, 'Sign in now')!.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'settings_signin', entryId: expect.stringMatching(uuid) });

  hooks.account = { state: 'signed-in', plan, balance: '12.00' };
  await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
  expect(actions(page)).toEqual(['Sign out']);
  expect(page.querySelector('.om-account-metrics, .om-plan-guide')).toBeNull();
  expect(page.textContent).toContain('Model providers');
  expect(offer()).toBeNull();
});

it.each(['account', 'subscription'] as const)('shows the localized sign-in offer on the %s page', async section => {
  const page = await open({ state: 'signed-out' }, 'zh-CN', section);
  const guide = page.querySelector<HTMLElement>('[data-guide="sign-in"]')!;
  expect(guide.querySelector('h2')?.textContent).toBe('登录享 10 款旗舰最高 365 天无限生成');
  expect(guide.querySelector('h2 span')?.textContent).toBe('最高 365 天无限生成');
  expect(guide.querySelector('h2 + span')?.textContent).toBe('年终特惠 · 低至 4 折');
  expect(actions(guide)).toEqual(['立即登录']);
  expect(guide.querySelector('p')?.textContent).toBe('Nano Banana 3｜Magi-2｜Seedream 5.5｜Seedream 5.0');
  expect([...guide.querySelectorAll('p [data-brand="true"]')].map(icon => icon.getAttribute('data-provider')))
    .toEqual(['nano-banana', 'sandai', 'bytedance', 'bytedance']);
  expect(guide.querySelector('ul, .om-account-offer')).toBeNull();
  expect(page.querySelectorAll('.om-account-metrics .om-card')).toHaveLength(section === 'subscription' ? 2 : 0);
  expect(page.querySelector('[data-guide="upgrade"]')).toBeNull();
});

it('starts login from the signed-out subscription offer and switches to upgrade after Free sign-in', async () => {
  const page = await open({ state: 'signed-out' }, 'en', 'subscription');
  const guide = page.querySelector<HTMLElement>('[data-guide="sign-in"]')!;
  expect(guide.querySelector('h2')?.textContent).toBe('Sign in for up to 365 days unlimited on 10 flagships');
  expect(guide.querySelector('h2 + span')?.textContent).toBe('Year-End · Up to 60% Off');
  expect(guide.querySelector('ul, .om-account-offer')).toBeNull();
  expect(actions(guide)).toEqual(['Sign in now']);
  expect(page.querySelectorAll('.om-account-metrics .om-card')).toHaveLength(2);

  hooks.account = { state: 'authorizing', authorizationUrl: activation };
  await act(async () => button(guide, 'Sign in now')!.click());
  expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'settings_signin', entryId: expect.stringMatching(uuid) });
  expect(page.querySelector('[data-guide]')).toBeNull();
  expect(button(page, 'Cancel')).toBeTruthy();

  hooks.account = { state: 'signed-in', plan: 'free' };
  await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
  expect(page.querySelector('[data-guide="upgrade"]')).toBeNull();
});

it('remembers the upgrade when an Agent media request opened the page signed out, and not for a plain sign-in', async () => {
  const originalUrl = window.location.href;
  try {
    resetUpgradeIntent();
    window.history.replaceState(null, '', '/settings/providers?provider=account&entry_from=agent_media_signed_out');
    let page = await open({ state: 'signed-out' }, 'en', 'subscription');
    hooks.account = { state: 'authorizing', authorizationUrl: activation };
    await act(async () => button(page.querySelector<HTMLElement>('[data-guide="sign-in"]')!, 'Sign in now')!.click());
    const login = hooks.request.mock.calls.find(call => call[0] === 'settings/account/login')!;
    // The plans dialog later opens under the Agent media hook with the sign-in's own entry id.
    expect(peekUpgradeIntent()).toMatchObject({ reason: 'agent_media_sign_in', attribution: { hookId: 'agent_media_gate', entryId: (login[2] as { entryId: string }).entryId } });

    act(() => root!.unmount()); document.body.innerHTML = ''; resetUpgradeIntent();
    window.history.replaceState(null, '', '/settings/account');
    page = await open({ state: 'signed-out' }, 'en', 'subscription');
    hooks.account = { state: 'authorizing', authorizationUrl: activation };
    await act(async () => button(page.querySelector<HTMLElement>('[data-guide="sign-in"]')!, 'Sign in now')!.click());
    expect(peekUpgradeIntent()).toBeNull();
  } finally {
    window.history.replaceState(null, '', originalUrl);
    resetUpgradeIntent();
  }
});

it('renders plan and balance metrics without the retired upgrade offer card for Free, Go, and paid plans', async () => {
  for (const plan of ['free', 'go']) {
    const page = await open({ state: 'signed-in', user: { email: 'ada@example.test' }, plan, balance: '0.00' }, 'en', 'subscription');
    expect(page.querySelector('[data-guide="upgrade"]')).toBeNull();
    expect(page.querySelector('.om-account-metrics')?.textContent).toContain(plan === 'free' ? 'Free plan' : 'Go');
    const manage = page.querySelector('.om-settings-section .om-button');
    if (plan === 'go') expect(manage?.textContent).toBe('Manage subscription');
    else expect(manage).toBeNull();
    expect(page.querySelector('.om-account-summary')).toBeNull();
  }
  const paid = await open({ state: 'signed-in', user: { email: 'ada@example.test' }, plan: 'plus', balance: '12.00' }, 'en', 'subscription');
  expect(paid.querySelector('[data-guide="upgrade"]')).toBeNull();
});

it('forwards pending studio/modality and URL entry_from attribution across login, subscription, and checkout-return refresh', async () => {
  const originalUrl = window.location.href;
  try {
    window.history.replaceState(null, '', '/settings/providers?provider=account&entry_from=agent_game_publish_signed_out');
    const signInEntryId = '11111111-2222-4333-8444-555555555555';
    setPendingAttribution('sign_in', 'studio_generate', signInEntryId, { studioId: 'design', modality: 'video' });
    const page = await open({ state: 'signed-out' }, 'en', 'account');
    await act(async () => button(page, 'Sign in now')!.click());
    expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', {
      hookId: 'studio_generate',
      entryId: signInEntryId,
      studioId: 'design',
      modality: 'video',
      entryFrom: 'agent_game_publish_signed_out',
    });

    act(() => root!.unmount()); document.body.innerHTML = '';
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/settings/providers?provider=account&entry_from=agent_media_upgrade_go');
    const subEntryId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    setPendingAttribution('subscription', 'studio_free_gate', subEntryId, { studioId: 'assets', modality: 'audio' });
    const subPage = await open({ state: 'signed-in', plan: 'go', balance: '0.00' }, 'en', 'subscription');
    hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { opened: true } : hooks.account);
    hooks.request.mockClear();
    await act(async () => subPage.querySelector<HTMLButtonElement>('.om-settings-section button.om-button')!.click());
    expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', {
      hookId: 'studio_free_gate',
      entryId: subEntryId,
      studioId: 'assets',
      modality: 'audio',
      entryFrom: 'agent_media_upgrade_go',
    });

    hooks.account = { state: 'signed-in', plan: 'plus', balance: '10.00', consoleUrl: 'https://open-design.ai/cloud' };
    await act(async () => window.dispatchEvent(new Event('focus')));
    const refreshCall = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'entitlement_refresh_result');
    expect(refreshCall?.[1]).toMatchObject({
      page_name: 'settings',
      hook_id: 'studio_free_gate',
      entry_id: subEntryId,
      outcome: 'success',
      plan_changed: true,
      studio_id: 'assets',
      modality: 'audio',
      entry_from: 'agent_media_upgrade_go',
    });
  } finally {
    window.history.replaceState(null, '', originalUrl);
  }
});

it('coalesces simultaneous cold-start settings/account reads without caching settled responses', async () => {
  let resolveFirst!: (value: AccountSummary) => void;
  const firstResponse = new Promise<AccountSummary>(resolve => { resolveFirst = resolve; });
  hooks.request.mockReturnValueOnce(firstResponse);

  const a = fetchAccountSummary({ coalesce: true });
  const b = fetchAccountSummary({ coalesce: true });
  expect(hooks.request).toHaveBeenCalledTimes(1);
  expect(a).toBe(b);

  const freshAccount: AccountSummary = { state: 'signed-in', plan: 'plus', balance: '5.00', consoleUrl: 'https://open-design.ai/cloud' };
  hooks.request.mockResolvedValueOnce(freshAccount);
  const nonCoalesced = await fetchAccountSummary({ coalesce: false });
  expect(hooks.request).toHaveBeenCalledTimes(2);
  expect(nonCoalesced).toEqual(freshAccount);

  const initialAccount: AccountSummary = { state: 'signed-out', consoleUrl: 'https://open-design.ai/cloud' };
  resolveFirst(initialAccount);
  expect(await a).toEqual(initialAccount);

  hooks.request.mockResolvedValueOnce(freshAccount);
  expect(await fetchAccountSummary({ coalesce: true })).toEqual(freshAccount);
  expect(hooks.request).toHaveBeenCalledTimes(3);

  // Rejection clears pendingAccountSummary so subsequent calls retry cleanly.
  hooks.request.mockRejectedValueOnce(new Error('gateway down'));
  const failedA = fetchAccountSummary({ coalesce: true });
  const failedB = fetchAccountSummary({ coalesce: true });
  expect(failedA).toBe(failedB);
  await expect(failedA).rejects.toThrow('gateway down');
  await expect(failedB).rejects.toThrow('gateway down');

  hooks.request.mockResolvedValueOnce(freshAccount);
  expect(await fetchAccountSummary({ coalesce: true })).toEqual(freshAccount);
  expect(hooks.request).toHaveBeenCalledTimes(5);

  // Billing refresh bypasses and clears any in-flight coalesced read.
  let resolveStale!: (value: AccountSummary) => void;
  hooks.request.mockReturnValueOnce(new Promise<AccountSummary>(resolve => { resolveStale = resolve; }));
  const stalePending = fetchAccountSummary({ coalesce: true });
  hooks.request.mockResolvedValueOnce(freshAccount);
  expect(await fetchAccountSummary({ billing: true })).toEqual(freshAccount);
  hooks.request.mockResolvedValueOnce(freshAccount);
  const afterBilling = fetchAccountSummary({ coalesce: true });
  expect(afterBilling).not.toBe(stalePending);
  expect(await afterBilling).toEqual(freshAccount);
  resolveStale(initialAccount);
  await stalePending;
});

it('coalesces overlapping and short-window automatic hosted billing refreshes while explicit refreshes bypass', async () => {
  vi.useFakeTimers();
  resetAccountSummaryCacheForTest();
  const summary = { authenticated: true, user: { id: 'test-user' }, billing: { plan: 'free' } };
  let complete!: (value: typeof summary) => void;
  try {
    hooks.request.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const first = readHostedAccountSummary(true, true);
    const second = readHostedAccountSummary(true, true);
    const ordinary = readHostedAccountSummary(false, true);
    expect(hooks.request).toHaveBeenCalledTimes(1);
    hooks.request.mockResolvedValueOnce(summary);
    expect((await readHostedAccountSummary(true, false)).state).toBe('signed-in');
    expect(hooks.request).toHaveBeenCalledTimes(2);
    complete(summary);
    expect((await first).state).toBe('signed-in');
    expect((await second).state).toBe('signed-in');
    expect((await ordinary).state).toBe('signed-in');
    // Still within the short automatic billing freshness window: reuses the settled read.
    expect((await readHostedAccountSummary(true, true)).state).toBe('signed-in');
    expect(hooks.request).toHaveBeenCalledTimes(2);
    // After the window expires, automatic billing refresh fetches again.
    vi.advanceTimersByTime(10_000);
    hooks.request.mockResolvedValueOnce(summary);
    expect((await readHostedAccountSummary(true, true)).state).toBe('signed-in');
    expect(hooks.request).toHaveBeenCalledTimes(3);
  } finally {
    resetAccountSummaryCacheForTest();
    vi.useRealTimers();
  }
});

it('publishes one verified cold account read to all consumers without refetching on its own identity event', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  const accounts: Array<ReturnType<typeof useAccountSummary>['account']> = [];
  const Subscriber = ({ index }: { index: number }) => {
    accounts[index] = useAccountSummary().account;
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const announce = vi.fn();
  window.addEventListener('motion:account-changed', announce);
  try {
    hooks.request.mockResolvedValue({ authenticated: true, user: { id: 'fresh-session' }, activeWorkspace: { id: 'workspace' }, billing: { plan: 'free' } });
    await act(async () => root!.render(<><Subscriber index={0} /><Subscriber index={1} /></>));
    expect(accounts.map(account => account?.userId)).toEqual(['fresh-session', 'fresh-session']);
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary')).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('motion:account-changed', announce);
    act(() => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  }
});

it('ODSM-057 keeps the verified account and project through one 503 and recovers on the next menu refresh', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  setSwrCacheEnabledForTests(true);
  const summary = { authenticated: true, user: { id: 'a', displayName: 'A' }, activeWorkspace: { id: 'w1' } };
  const project = { activeId: 'p1', projects: [{ id: 'p1', title: 'Demo' }] };
  hooks.request.mockResolvedValueOnce(summary)
    .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }))
    .mockResolvedValueOnce({ ...summary, user: { ...summary.user, displayName: 'A updated' } });
  let model!: ReturnType<typeof useAccountSummary>;
  const Subscriber = () => { model = useAccountSummary(); return null; };
  root = createRoot(document.createElement('div'));
  try {
    await act(async () => root!.render(<Subscriber />));
    expect(model.account).toMatchObject({ state: 'signed-in', userId: 'a', user: { name: 'A' } });
    writeSwrCache('private', 'workspace-catalog', project);

    await act(async () => { await model.refresh(true, true); });
    expect(model.error).toBe(true);
    expect(model.account).toMatchObject({ state: 'signed-in', userId: 'a', user: { name: 'A' } });
    expect(getPrivateSwrIdentity()).toBe('a:w1');
    expect(readSwrCache('private', 'workspace-catalog')).toEqual(project);

    await act(async () => { await model.refresh(true, true); });
    expect(model.error).toBe(false);
    expect(model.account).toMatchObject({ state: 'signed-in', userId: 'a', user: { name: 'A updated' } });
    expect(readSwrCache('private', 'workspace-catalog')).toEqual(project);
    expect(hooks.request.mock.calls.map(([route]) => route)).toEqual([
      'account/summary', 'account/summary?refresh=true', 'account/summary?refresh=true',
    ]);
  } finally {
    act(() => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setSwrCacheEnabledForTests(null);
    setCachedCloudDisklessMode(null);
  }
});

it.each([false, true])('publishes a pending page summary during landing owner verification (billing=%s)', async billing => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const originalUrl = window.location.href;
  window.history.replaceState(null, '', '/agent?home_handoff=draft');
  const tab = vi.spyOn(landing, 'getOrCreateLandingTabId').mockReturnValue('tab');
  const read = vi.spyOn(landing, 'readLandingHomeHandoff').mockResolvedValue({
    id: 'draft', createdAt: Date.now(), ownerKind: 'authenticated', ownerAccountId: 'owner',
    prompt: 'private', model: 'wanted', files: [], media: {}, rolloutAutoSend: false,
  });
  const claim = vi.spyOn(landing, 'claimLandingHomeHandoff').mockResolvedValue({ status: 'bound' });
  const identity = { authenticated: true, user: { id: 'user', appUserId: 'owner' }, activeWorkspace: { id: 'workspace' } };
  let complete!: () => void;
  hooks.request.mockReturnValueOnce(new Promise(resolve => {
    complete = () => resolve({ ...identity, billing: { plan: 'plus', balanceUsd: '5.00' } });
  })).mockResolvedValue(identity);
  let model!: ReturnType<typeof useAccountSummary>;
  function Subscriber() {
    model = useAccountSummary({ eager: false });
    const { refresh } = model;
    useEffect(() => { void refresh(billing, true); }, [refresh]);
    useLandingHomeHandoff({
      active: true, agents: [], agentsLoaded: false, chatId: null, cloudGuest: false, cloudAccountEpoch: 1,
      selection: { engine: 'pilot', model: 'default', reasoning: 'default' }, routedChatIdRef: { current: null },
      setSelection: vi.fn(), markModelPicked: vi.fn(), onChatIdChange: vi.fn(), applyPendingHandoff: vi.fn(),
    });
    return null;
  }
  root = createRoot(document.createElement('div'));
  try {
    await act(async () => root!.render(<Subscriber />));
    expect(claim).toHaveBeenCalledWith('draft', 'tab',
      expect.objectContaining({ appUserId: 'owner', workspaceId: 'workspace' }), true);
    expect(model.account).toBeNull();
    await act(async () => { complete(); });
    expect(model.account).toMatchObject({ plan: 'plus', balance: '5.00' });
    // A later owner check must also bypass the settled summary without replacing it.
    hooks.request.mockResolvedValueOnce({ ...identity, activeWorkspace: { id: 'other' } });
    expect((await readHostedAccountSummary(false, 'isolated')).activeWorkspace?.id).toBe('other');
    expect(await readHostedAccountSummary(billing, true)).toMatchObject({ plan: 'plus', balance: '5.00' });
  } finally {
    act(() => root!.unmount());
    root = undefined;
    tab.mockRestore();
    read.mockRestore();
    claim.mockRestore();
    window.history.replaceState(null, '', originalUrl);
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  }
});

it.each(['signed-out', '401'])('rejects a %s owner check without evicting the page summary', async response => {
  resetAccountSummaryCacheForTest();
  try {
    hooks.request.mockResolvedValue({ authenticated: true, user: { id: 'user' }, billing: { plan: 'plus' } });
    await readHostedAccountSummary(true, true);
    if (response === '401') hooks.request.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
    else hooks.request.mockResolvedValueOnce({ authenticated: false });
    expect((await readHostedAccountSummary(false, 'isolated')).state).toBe('signed-out');
    expect((await readHostedAccountSummary(true, true)).plan).toBe('plus');
    expect(hooks.request).toHaveBeenCalledTimes(2);
  } finally {
    resetAccountSummaryCacheForTest();
  }
});

it('does not publish an automatic billing read from before an account-change event', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  let model!: ReturnType<typeof useAccountSummary>;
  const Subscriber = () => { model = useAccountSummary({ eager: false }); return null; };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  try {
    await act(async () => root!.render(<Subscriber />));
    const previous = { authenticated: true, user: { id: 'previous' }, billing: { plan: 'free' } };
    const next = { authenticated: true, user: { id: 'next' }, billing: { plan: 'go' } };
    let complete!: (value: typeof previous) => void;
    hooks.request.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    let pending!: Promise<unknown>;
    act(() => { pending = model.refresh(true, true); });
    hooks.request.mockResolvedValue(next);
    await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
    expect(model.account?.userId).toBe('next');
    const billingReads = () => hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true').length;
    const before = billingReads();
    const fresh = await readHostedAccountSummary(true, true);
    expect(fresh.userId).toBe('next');
    expect(billingReads()).toBe(before + 1);
    await act(async () => { complete(previous); await pending; });
    expect(model.account?.userId).toBe('next');
  } finally {
    act(() => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('clears remembered template attribution on sign-out and cross-account identity switches while preserving guest-to-sign-in attribution', async () => {
  try {
    // 1) Guest browses a template, then signs in -> remembered template survives into post-sign-in upgrade
    const guestPage = await open({ state: 'signed-out' }, 'en', 'account');
    rememberActiveTemplateAttribution({ gameId: 'gold-miner' });
    hooks.account = { state: 'signed-in', user: { email: 'alice@example.test' }, plan: 'free', consoleUrl: 'https://open-design.ai/cloud' };
    await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
    expect(readActiveTemplateAttribution()).toEqual({ gameId: 'gold-miner' });

    // 2) Signed-in Alice signs out -> remembered template is cleared immediately
    hooks.request.mockImplementation(async (route: string) => (
      route === 'settings/account/logout'
        ? { state: 'signed-out', consoleUrl: 'https://open-design.ai/cloud' }
        : hooks.account
    ));
    await act(async () => button(guestPage, 'Sign out')!.click());
    expect(readActiveTemplateAttribution()).toBeNull();

    // 3) Signed-in Alice switches directly to Bob (e.g., refreshed from another tab) -> cleared
    act(() => root!.unmount()); document.body.innerHTML = '';
    await open({ state: 'signed-in', user: { email: 'alice@example.test' }, plan: 'free' }, 'en', 'account');
    rememberActiveTemplateAttribution({ templateId: 'kinetic-intro-01' });
    hooks.account = { state: 'signed-in', user: { email: 'bob@example.test' }, plan: 'go', consoleUrl: 'https://open-design.ai/cloud' };
    await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
    expect(readActiveTemplateAttribution()).toBeNull();
  } finally {
    clearActiveTemplateAttribution();
  }
});

it('signs out via /auth/logout in cloud mode on /settings/account without calling local settings/account/logout', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }),
  );
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  try {
    const page = await open({
      state: 'signed-in',
      user: { name: 'Ada', email: 'ada@example.test' },
      plan: 'plus',
    }, 'en', 'account');
    hooks.request.mockClear();
    localStorage.setItem('motion.super-agent.read-result.chat-a', '{}');
    localStorage.setItem('motion.super-agent.read-result.chat-b', '{}');
    localStorage.setItem('motion.studio.locale', 'en');

    await act(async () => {
      button(page, 'Sign out')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchSpy).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
    }));
    expect(safeLocalStorage()?.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(hooks.request).not.toHaveBeenCalledWith('settings/account/logout', expect.anything(), expect.anything());
    expect(document.body.textContent).not.toContain('Action not completed');
    expect(document.body.textContent).not.toContain('Could not sign out');
    expect(replace).toHaveBeenCalledExactlyOnceWith('/');
    expect(localStorage.getItem('motion.super-agent.read-result.chat-a')).toBeNull();
    expect(localStorage.getItem('motion.super-agent.read-result.chat-b')).toBeNull();
    expect(localStorage.getItem('motion.studio.locale')).toBe('en');
    expect(page.textContent).toContain('Sign in now');
    expect(vi.mocked(notifyProvidersChanged)).toHaveBeenCalled();
    await act(async () => button(page, 'Sign in now')!.click());
    expect(assign).toHaveBeenCalledTimes(1);
    const login = new URL(String(assign.mock.calls[0]?.[0]), window.location.origin);
    expect(login.searchParams.get('prompt')).toBe('login');

    // Failed /auth/logout surfaces the localized sign-out error instead of silently succeeding.
    replace.mockClear();
    resetAccountSummaryCacheForTest();
    act(() => root?.unmount()); document.body.innerHTML = '';
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'failed' }), { status: 500 }));
    const retryPage = await open({
      state: 'signed-in',
      user: { name: 'Ada', email: 'ada@example.test' },
      plan: 'plus',
    }, 'zh-CN', 'account');
    localStorage.setItem('motion.super-agent.read-result.retry-chat', '{}');
    await act(async () => {
      button(retryPage, '退出登录')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(replace).not.toHaveBeenCalled();
    expect(localStorage.getItem('motion.super-agent.read-result.retry-chat')).toBe('{}');
    expect(document.body.textContent).toContain('无法退出登录');
    expect(retryPage.textContent).toContain('退出登录');
  } finally {
    replace.mockRestore();
    localStorage.removeItem('motion.super-agent.read-result.retry-chat');
    localStorage.removeItem('motion.studio.locale');
    assign.mockRestore();
    fetchSpy.mockRestore();
    resetOdSilentSignInAfterSignIn();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('opens hosted /auth/upgrade-handoff for Manage subscription and openPlansDialogWith in cloud web mode', async () => {
  const originalUrl = window.location.href;
  window.history.replaceState(null, '', '/explore?od_campaign_id=qa_camp_02&utm_source=qa_test&tracking_context=22222222-2222-2222-2222-222222222222');
  captureLandingAttribution();
  window.history.replaceState(null, '', '/settings/subscription');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const openedTab = { opener: window as Window | null };
  const openSpy = vi.spyOn(window, 'open').mockReturnValue(openedTab as unknown as Window);
  try {
    hooks.account = {
      authenticated: true,
      authMode: 'oidc',
      consoleUrl: 'https://open-design.ai',
      user: { id: 'u-1', appUserId: 'usr_app_42', email: 'ada@example.test', displayName: 'Ada' },
      billing: { plan: 'plus', balanceUsd: 12 },
    };
    hooks.request.mockImplementation(async () => hooks.account);
    const container = document.createElement('div'); document.body.append(container); root = createRoot(container);
    await act(async () => root!.render(
      <I18nProvider initialLocale="zh-CN">
        <AccountSettings subscription openProviders={() => {}} />
      </I18nProvider>,
    ));
    hooks.request.mockClear();

    const manage = [...container.querySelectorAll<HTMLButtonElement>('.om-settings-section button.om-button')]
      .find(item => item.textContent === '管理订阅')!;
    expect(manage).toBeDefined();

    await act(async () => manage.click());

    expect(hooks.request).not.toHaveBeenCalledWith('settings/account/subscription', expect.anything(), expect.anything());
    expect(openSpy).toHaveBeenCalledTimes(1);
    const openedUrl = new URL(String(openSpy.mock.calls[0][0]));
    expect(openedUrl.pathname).toBe('/auth/upgrade-handoff');
    expect(openedUrl.searchParams.get('targetPath')).toBe('/dashboard');
    expect(openedUrl.searchParams.get('billing')).toBe('plan');
    expect(openedUrl.searchParams.get('requireAuth')).toBe('1');
    expect(openedUrl.searchParams.get('expectedAppUserId')).toBe('usr_app_42');
    expect(openedUrl.searchParams.get('od_entry_source')).toBe('settings_subscription');
    expect(openedUrl.searchParams.get('od_campaign_id')).toBe('qa_camp_02');
    expect(openedUrl.searchParams.get('utm_source')).toBe('qa_test');
    expect(openedUrl.searchParams.get('tracking_context')).toBe('22222222-2222-2222-2222-222222222222');
    expect(openedTab.opener).toBeNull();
    expect(document.body.textContent).not.toContain('无法打开浏览器，请重试。');

    // Popup-blocked browser falls back to an inline link instead of an error toast.
    openSpy.mockReturnValueOnce(null);
    await act(async () => manage.click());
    const fallbackLink = container.querySelector<HTMLAnchorElement>('.om-settings-section > a.om-button');
    expect(fallbackLink).not.toBeNull();
    expect(new URL(fallbackLink!.href).pathname).toBe('/auth/upgrade-handoff');
    expect(document.body.textContent).not.toContain('无法打开浏览器，请重试。');

    // openPlansDialogWith also avoids local settings/account/subscription in cloud mode,
    // and falls back to a same-tab handoff when the popup is blocked.
    openSpy.mockClear();
    openSpy.mockReturnValueOnce(openedTab as unknown as Window);
    await openPlansDialogWith({ hookId: 'studio_free_gate', entryId: crypto.randomUUID(), studioId: 'assets', modality: 'audio' });
    expect(hooks.request).not.toHaveBeenCalledWith('settings/account/subscription', expect.anything(), expect.anything());
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(new URL(String(openSpy.mock.calls[0][0])).pathname).toBe('/auth/upgrade-handoff');

    openSpy.mockReturnValueOnce(null);
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    await openPlansDialogWith({ hookId: 'studio_free_gate', entryId: crypto.randomUUID(), studioId: 'assets', modality: 'audio' });
    expect(new URL(String(assignSpy.mock.calls[0][0])).pathname).toBe('/auth/upgrade-handoff');
    assignSpy.mockRestore();
  } finally {
    sessionStorage.clear();
    window.history.replaceState(null, '', originalUrl);
    openSpy.mockRestore();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('omits the retired Account upgrade card for signed-in Free accounts', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  try {
    const page = await open({ state: 'signed-in', plan: 'free', authMode: 'oidc' });
    expect(page.querySelector('[data-guide="upgrade"]')).toBeNull();
    expect([...page.querySelectorAll('button')].find(item => item.textContent === 'Upgrade to Plus')).toBeUndefined();
  } finally {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('shares the exact entry_id between SignInGuide and UpgradeGuide element_viewed and their CTA clicks', async () => {
  const { AccountStatus, UpgradeGuide, useAccountSignIn } = await import('./AccountSettingsPanel');
  setCachedCloudDisklessMode(false);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
  const origFetch = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (_input, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<{ event_name: string; properties: Record<string, unknown> }> };
    if (Array.isArray(body.events)) sent.push(...body.events);
    return Response.json({ ok: true });
  }));
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', env: 'test', surface: 'cloud_web', posthogEnabled: true, allowlistEnabled: true,
    appVersion: '2.0.0', appCommit: '1234567', testRunId: '55555555-5555-4555-8555-555555555555',
  }));
  const host = document.createElement('div');
  document.body.append(host);
  const localRoot = createRoot(host);
  try {
    // 1. SignInGuide rendered by default AccountStatus shares entry_id with login CTA click
    hooks.request.mockResolvedValue({ state: 'signed-out', connections: [] });
    const SignInHarness = () => {
      const { action, busy } = useAccountSignIn('account', () => {});
      return <AccountStatus account={{ state: 'signed-out', connections: [] }} busy={busy} action={action} showToast={() => {}} />;
    };
    await act(async () => localRoot.render(<SignInHarness />));
    hooks.request.mockResolvedValueOnce({ state: 'authorizing', connections: [] });
    const signInBtn = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Sign in with OpenDesign'));
    expect(signInBtn).toBeDefined();
    await act(async () => signInBtn!.click());
    await flushTrackingV2();

    const loginCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/login');
    expect(loginCall).toBeDefined();
    const loginAttr = loginCall?.[2] as { hookId: string; entryId: string };
    expect(loginAttr.hookId).toBe('settings_signin');
    expect(loginAttr.entryId).toMatch(uuid);
    expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'settings_signin').map(e => e.properties)).toMatchObject([
      { page: 'account', area: 'entitlement_gate', element: 'gate', hook_id: 'settings_signin', entry_id: loginAttr.entryId },
    ]);
    expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'sign_in').map(e => e.properties)).toMatchObject([
      { page: 'account', area: 'entitlement_gate', element: 'sign_in', hook_id: 'settings_signin', entry_id: loginAttr.entryId },
    ]);

    // 2. UpgradeGuide shares entry_id with view_plans click & subscription POST
    sent.length = 0;
    const UpgradeHarness = () => {
      const { subscription } = useAccountSignIn('account', () => {});
      return <UpgradeGuide plan="free" subscription={subscription} />;
    };
    hooks.request.mockResolvedValue({ state: 'signed-in', plan: 'free', connections: [] });
    await act(async () => localRoot.render(<UpgradeHarness />));
    hooks.request.mockResolvedValueOnce({ url: 'https://open-design.ai/pricing', opened: true });
    const upgradeBtn = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Upgrade to Plus'));
    expect(upgradeBtn).toBeDefined();
    await act(async () => upgradeBtn!.click());
    await flushTrackingV2();

    const subCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/subscription');
    expect(subCall).toBeDefined();
    const subAttr = subCall?.[2] as { hookId: string; entryId: string };
    expect(subAttr.hookId).toBe('settings_subscription');
    expect(subAttr.entryId).toMatch(uuid);
    expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'workspace_upgrade').map(e => e.properties)).toMatchObject([
      { page: 'account', area: 'entitlement_gate', element: 'gate', hook_id: 'workspace_upgrade', entry_id: subAttr.entryId },
    ]);
    expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'view_plans').map(e => e.properties)).toMatchObject([
      { page: 'account', area: 'entitlement_gate', element: 'view_plans', hook_id: 'workspace_upgrade', entry_id: subAttr.entryId },
    ]);

    // 3. Remounting SignInGuide / UpgradeGuide in the same visit reuses the previously emitted entry_id on click
    sent.length = 0;
    hooks.request.mockClear();
    act(() => localRoot.unmount());
    const remountRoot = createRoot(host);
    try {
      hooks.request.mockResolvedValue({ state: 'signed-out', connections: [] });
      await act(async () => remountRoot.render(<SignInHarness />));
      hooks.request.mockResolvedValueOnce({ state: 'authorizing', connections: [] });
      const remountedSignIn = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Sign in with OpenDesign'));
      await act(async () => remountedSignIn!.click());
      await flushTrackingV2();
      const remountLoginCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/login');
      expect((remountLoginCall?.[2] as { entryId: string }).entryId).toBe(loginAttr.entryId);
      expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'settings_signin')).toHaveLength(0);
      expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'sign_in').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'sign_in', hook_id: 'settings_signin', entry_id: loginAttr.entryId },
      ]);

      sent.length = 0;
      hooks.request.mockClear();
      hooks.request.mockResolvedValue({ state: 'signed-in', plan: 'free', connections: [] });
      await act(async () => remountRoot.render(<UpgradeHarness />));
      hooks.request.mockResolvedValueOnce({ url: 'https://open-design.ai/pricing', opened: true });
      const remountedUpgrade = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Upgrade to Plus'));
      await act(async () => remountedUpgrade!.click());
      await flushTrackingV2();
      const remountSubCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/subscription');
      expect((remountSubCall?.[2] as { entryId: string }).entryId).toBe(subAttr.entryId);
      expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'workspace_upgrade')).toHaveLength(0);
      expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'view_plans').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'view_plans', hook_id: 'workspace_upgrade', entry_id: subAttr.entryId },
      ]);
    } finally {
      act(() => remountRoot.unmount());
    }

    // 4. Emitting A earlier in the visit, then setting pending attribution B and remounting emits B's gate view and keeps click paired to B
    const { setPendingAttribution } = await import('./entitlementAttribution');
    sent.length = 0;
    hooks.request.mockClear();
    const pendingSignInB = '11111111-1111-4111-8111-111111111111';
    const pendingSubB = '22222222-2222-4222-8222-222222222222';
    setPendingAttribution('sign_in', 'studio_generate', pendingSignInB);
    const pendingRoot = createRoot(host);
    try {
      hooks.request.mockResolvedValue({ state: 'signed-out', connections: [] });
      await act(async () => pendingRoot.render(<SignInHarness />));
      hooks.request.mockResolvedValueOnce({ state: 'authorizing', connections: [] });
      const pendingSignInBtn = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Sign in with OpenDesign'));
      await act(async () => pendingSignInBtn!.click());
      await flushTrackingV2();
      const pendingLoginCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/login');
      expect((pendingLoginCall?.[2] as { entryId: string }).entryId).toBe(pendingSignInB);
      expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'settings_signin').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'gate', hook_id: 'settings_signin', entry_id: pendingSignInB },
      ]);
      expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'sign_in').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'sign_in', hook_id: 'onboarding_signin', entry_id: pendingSignInB },
      ]);

      sent.length = 0;
      hooks.request.mockClear();
      setPendingAttribution('subscription', 'model_hub_upgrade', pendingSubB);
      hooks.request.mockResolvedValue({ state: 'signed-in', plan: 'free', connections: [] });
      await act(async () => pendingRoot.render(<UpgradeHarness />));
      hooks.request.mockResolvedValueOnce({ url: 'https://open-design.ai/pricing', opened: true });
      const pendingUpgradeBtn = [...host.querySelectorAll('button')].find(item => item.textContent?.includes('Upgrade to Plus'));
      await act(async () => pendingUpgradeBtn!.click());
      await flushTrackingV2();
      const pendingSubCall = hooks.request.mock.calls.find(call => call[0] === 'settings/account/subscription');
      expect((pendingSubCall?.[2] as { entryId: string }).entryId).toBe(pendingSubB);
      expect(sent.filter(e => e.event_name === 'element_viewed' && e.properties.hook_id === 'workspace_upgrade').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'gate', hook_id: 'workspace_upgrade', entry_id: pendingSubB },
      ]);
      expect(sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'view_plans').map(e => e.properties)).toMatchObject([
        { page: 'account', area: 'entitlement_gate', element: 'view_plans', hook_id: 'plan_tier_gate', entry_id: pendingSubB },
      ]);
    } finally {
      act(() => pendingRoot.unmount());
    }
  } finally {
    act(() => localRoot.unmount());
    host.remove();
    hooks.request.mockReset();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    resetTrackingV2ForTests();
    sessionStorage.clear();
    vi.stubGlobal('fetch', origFetch);
  }
});

it('tracks standalone Subscription actions and SubscriptionGuide sign-in fast clicks with paired entry_id (OPEND-6953)', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true, intersectionRatio: 0.5 }]); }
    disconnect() {}
  });
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  sessionStorage.clear();
  const openSpy = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as Window);
  const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_input, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
    if (Array.isArray(body.events)) sent.push(...body.events);
    return Response.json({ ok: true });
  }));
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', env: 'test', surface: 'cloud_web', posthogEnabled: true, allowlistEnabled: true,
    appVersion: '2.0.0', appCommit: '1234567', testRunId: '55555555-5555-4555-8555-555555555555',
  }));
  try {
    // 1. Standalone Subscription actions (manage_subscription, refresh_billing) emit page='account'
    const plusSubPage = await open({ state: 'signed-in', plan: 'plus', balance: '10.00', authMode: 'oidc' }, 'en', 'subscription');
    const manageBtn = [...plusSubPage.querySelectorAll('button')].find(item => item.textContent === 'Manage subscription')!;
    const refreshBtn = plusSubPage.querySelector<HTMLButtonElement>('button[aria-label="Refresh account"]')!;
    await act(async () => manageBtn.click());
    await act(async () => refreshBtn.click());
    await flushTrackingV2();

    expect(sent.filter(e => e.event_name === 'element_clicked').map(e => e.properties)).toEqual([
      expect.objectContaining({ page: 'account', area: 'account', element: 'manage_subscription' }),
      expect.objectContaining({ page: 'account', area: 'account', element: 'refresh_billing' }),
    ]);

    // 2. Cold fast-click (<1000ms before IO settles) on SubscriptionGuide sign-in card shares entry_id with subsequent IO view
    sent.length = 0;
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    try {
      const guestPage = await open({ state: 'signed-out', authMode: 'oidc' }, 'en', 'account');
      const signInNow = [...guestPage.querySelectorAll('button')].find(item => item.textContent === 'Sign in now')!;
      await act(async () => signInNow.click());
      act(() => vi.advanceTimersByTime(1000));
      await flushTrackingV2();

      const signInClick = sent.filter(e => e.event_name === 'element_clicked' && e.properties.area === 'offer_card');
      const signInView = sent.filter(e => e.event_name === 'element_viewed' && e.properties.area === 'offer_card');
      expect(signInClick).toHaveLength(1);
      expect(signInView).toHaveLength(1);
      expect(signInClick[0]!.properties).toMatchObject({
        page: 'account', area: 'offer_card', element: 'sign_in', hook_id: 'settings_signin', entry_id: expect.stringMatching(uuid),
      });
      expect(signInView[0]!.properties).toMatchObject({
        page: 'account', area: 'offer_card', element: 'card', hook_id: 'settings_signin', entry_id: signInClick[0]!.properties.entry_id,
      });
    } finally {
      assign.mockRestore();
    }
  } finally {
    openSpy.mockRestore();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    resetTrackingV2ForTests();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('throttles sequential automatic account/summary and refresh=true reads across lazy mounts while explicit refreshes still bypass (OPEND-6709)', async () => {
  vi.useFakeTimers();
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  const summary = {
    authenticated: true,
    user: { id: 'plus-user', email: 'plus@example.test' },
    activeWorkspace: { id: 'ws-1', slug: 'ws-1', name: 'Personal', role: 'owner' },
    billing: { plan: 'plus', balanceUsd: 12.5 },
  };
  hooks.request.mockResolvedValue(summary);

  let latestRefresh!: ReturnType<typeof useAccountSummary>['refresh'];
  const EagerConsumer = () => {
    const { refresh } = useAccountSummary();
    latestRefresh = refresh;
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  try {
    // 1) Initial mount fires 1 account/summary read.
    await act(async () => root!.render(<EagerConsumer />));
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary')).toHaveLength(1);

    // 2) A lazy-loaded route/nav component mounts shortly after: must reuse fresh summary instead of refetching.
    await act(async () => root!.render(<><EagerConsumer /><EagerConsumer /></>));
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary')).toHaveLength(1);

    // 3) Multiple automatic billing refreshes (e.g. header mount + focus + visibilitychange) within the throttle window coalesce to 1 call.
    await act(async () => { await latestRefresh(true, true); });
    await act(async () => { await latestRefresh(true, true); });
    await act(async () => { await latestRefresh(true, true); });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true')).toHaveLength(1);

    // 4) Explicit non-coalesced refresh (checkout / Settings retry) always bypasses the throttle window.
    await act(async () => { await latestRefresh(true, false); });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true')).toHaveLength(2);

    // 5) Once the throttle window expires, automatic billing refresh fetches again.
    vi.advanceTimersByTime(11_000);
    await act(async () => { await latestRefresh(true, true); });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true')).toHaveLength(3);
  } finally {
    act(() => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.useRealTimers();
  }
});

it('fetches agent-runtimes only once on cold cloud load when account identity hydrates from null, while refetching on real account changes (OPEND-6709)', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  resetAgentRuntimesCacheForTest();
  setPrivateSwrIdentity(null);
  hooks.request.mockImplementation(async (route: string) => {
    if (route === 'agent-runtimes') {
      return {
        deploymentMode: 'cloud',
        defaultRuntimeId: 'pilot',
        runtimes: [{ id: 'pilot', kind: 'cloud', label: 'Cloud', status: 'online', agents: [] }],
      };
    }
    return {
      authenticated: true,
      user: { id: 'signed-in-user', email: 'user@example.test' },
      activeWorkspace: { id: 'ws-cold', slug: 'ws-cold', name: 'Personal', role: 'owner' },
      billing: { plan: 'plus' },
    };
  });

  const ColdAgentPage = () => {
    useAccountSummary();
    useAgentRuntimes();
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  try {
    await act(async () => root!.render(<ColdAgentPage />));
    expect(hooks.request.mock.calls.filter(([route]) => route === 'agent-runtimes')).toHaveLength(1);

    // Explicit runtime change or external account switch must still trigger an immediate fresh fetch.
    await act(async () => { notifyRuntimesChanged(); });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'agent-runtimes')).toHaveLength(2);

    await act(async () => { window.dispatchEvent(new Event('motion:account-changed')); });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'agent-runtimes')).toHaveLength(3);
  } finally {
    act(() => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    resetAgentRuntimesCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  }
});

it('coalesces external motion:account-changed across multiple mounted hooks and prevents stale/unmounted cache leaks (OPEND-6709)', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  resetAgentRuntimesCacheForTest();
  setPrivateSwrIdentity(null);

  const v1 = {
    authenticated: true,
    user: { id: 'user-a', email: 'a@example.test' },
    activeWorkspace: { id: 'ws-a', slug: 'ws-a', name: 'A', role: 'owner' },
    billing: { plan: 'free', balanceUsd: 0 },
  };
  const v2 = {
    ...v1,
    billing: { plan: 'plus', balanceUsd: 20 },
  };
  const models: Array<ReturnType<typeof useAccountSummary>> = [];
  const Consumer = ({ index }: { index: number }) => {
    models[index] = useAccountSummary();
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  try {
    hooks.request.mockResolvedValue(v1);
    await act(async () => root!.render(<><Consumer index={0} /><Consumer index={1} /><Consumer index={2} /></>));
    // Populate billing freshness with v1, then run an explicit non-coalesced summary read returning v2:
    // a subsequent eager mount must never revert to older v1 billing cache.
    await act(async () => { await models[0].refresh(true, true); });
    hooks.request.mockResolvedValue(v2);
    await act(async () => { await models[0].refresh(false, false); });
    expect(models[0].account?.plan).toBe('plus');
    await act(async () => root!.render(<><Consumer index={0} /><Consumer index={1} /><Consumer index={2} /><Consumer index={3} /></>));
    expect(models[3].account?.plan).toBe('plus');

    // A slow pre-checkout coalesced read cannot overwrite a newer explicit checkout billing read.
    let resolveSlow!: (value: typeof v1) => void;
    hooks.request.mockReturnValueOnce(new Promise(resolve => { resolveSlow = resolve; }));
    let slowPending!: Promise<unknown>;
    await act(async () => {
      // Force expiry of cache via external event, then start a slow coalesced read.
      window.dispatchEvent(new Event('motion:account-changed'));
      // All 4 mounted consumers must coalesce onto exactly 1 account/summary request per event.
      expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary')).toHaveLength(3);
      slowPending = models[1].refresh(false, true);
    });
    hooks.request.mockResolvedValue(v2);
    await act(async () => { await models[0].refresh(true, false); });
    expect(models[0].account?.plan).toBe('plus');
    await act(async () => { resolveSlow(v1); await slowPending; });
    expect(models[0].account?.plan).toBe('plus');

    // A slow coalesced summary cannot overwrite a newer coalesced billing refresh,
    // and a slow explicit read cannot overwrite a newer explicit read.
    let resolveSlowSummary!: (value: typeof v1) => void;
    let resolveNewerBilling!: (value: typeof v2) => void;
    hooks.request.mockReturnValueOnce(new Promise(resolve => { resolveSlowSummary = resolve; }));
    hooks.request.mockReturnValueOnce(new Promise(resolve => { resolveNewerBilling = resolve; }));
    let slowSummaryPending!: Promise<unknown>;
    let newerBillingPending!: Promise<unknown>;
    await act(async () => {
      window.dispatchEvent(new Event('motion:account-changed'));
      slowSummaryPending = models[1].refresh(false, true);
      newerBillingPending = models[0].refresh(true, true);
    });
    await act(async () => { resolveNewerBilling(v2); await newerBillingPending; });
    expect(models[0].account?.plan).toBe('plus');
    await act(async () => { resolveSlowSummary(v1); await slowSummaryPending; });
    expect(models[0].account?.plan).toBe('plus');

    let resolveSlowExplicit!: (value: typeof v1) => void;
    hooks.request.mockReturnValueOnce(new Promise(resolve => { resolveSlowExplicit = resolve; }));
    let slowExplicitPending!: Promise<unknown>;
    await act(async () => { slowExplicitPending = models[1].refresh(true, false); });
    hooks.request.mockResolvedValueOnce(v2);
    await act(async () => { await models[0].refresh(true, false); });
    expect(models[0].account?.plan).toBe('plus');
    await act(async () => { resolveSlowExplicit(v1); await slowExplicitPending; });
    expect(models[0].account?.plan).toBe('plus');

    // An overlapping automatic billing refresh on tab return coalesces onto an in-flight
    // explicit checkout refresh instead of superseding it or issuing a duplicate request.
    const billingCallsBeforeOverlap = hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true').length;
    let resolveCheckoutBilling!: (value: typeof v2) => void;
    hooks.request.mockReturnValueOnce(new Promise(resolve => { resolveCheckoutBilling = resolve; }));
    let explicitCheckout!: Promise<Awaited<ReturnType<typeof models[0]['refresh']>>>;
    let autoFocusBilling!: Promise<Awaited<ReturnType<typeof models[1]['refresh']>>>;
    await act(async () => {
      explicitCheckout = models[0].refresh(true, false);
      autoFocusBilling = models[1].refresh(true, true);
    });
    expect(hooks.request.mock.calls.filter(([route]) => route === 'account/summary?refresh=true').length).toBe(billingCallsBeforeOverlap + 1);
    let explicitResult: Awaited<ReturnType<typeof models[0]['refresh']>>;
    let autoResult: Awaited<ReturnType<typeof models[1]['refresh']>>;
    await act(async () => {
      resolveCheckoutBilling(v2);
      [explicitResult, autoResult] = await Promise.all([explicitCheckout, autoFocusBilling]);
    });
    expect(explicitResult?.plan).toBe('plus');
    expect(autoResult?.plan).toBe('plus');

    // Unmounting the last useAgentRuntimes subscriber invalidates in-flight runtimes so User A's
    // late response never leaks to User B's subsequent mount.
    let resolveUserARuntimes!: (value: unknown) => void;
    let runtimeCalls = 0;
    hooks.request.mockImplementation((route: string) => {
      if (route === 'agent-runtimes') {
        runtimeCalls += 1;
        if (runtimeCalls === 1) return new Promise(resolve => { resolveUserARuntimes = resolve; });
        return Promise.resolve({
          deploymentMode: 'cloud',
          defaultRuntimeId: 'pilot',
          runtimes: [{ id: 'user-b-bridge', kind: 'bridge', label: 'B', status: 'online', agents: [] }],
        });
      }
      return Promise.resolve(v2);
    });
    let latestRuntimeIds: string[] = [];
    const RuntimeOnly = () => {
      const { data } = useAgentRuntimes();
      latestRuntimeIds = data?.runtimes.map(r => r.id) ?? [];
      return null;
    };
    await act(async () => root!.render(<RuntimeOnly />));
    // Unmount while User A's request is still in-flight, then resolve it and mount User B.
    act(() => root!.unmount());
    resolveUserARuntimes({
      deploymentMode: 'cloud',
      defaultRuntimeId: 'pilot',
      runtimes: [{ id: 'user-a-private-bridge', kind: 'bridge', label: 'A', status: 'online', agents: [] }],
    });
    await Promise.resolve();
    root = createRoot(container);
    await act(async () => root!.render(<RuntimeOnly />));
    expect(runtimeCalls).toBe(2);
    expect(latestRuntimeIds).toEqual(['user-b-bridge']);
  } finally {
    act(() => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    resetAgentRuntimesCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  }
});

it('refreshes billing on a Studio return and keeps previously armed drafts manual on replay', async () => {
  const original = window.location.href;
  const instruction = 'First line\nSecond line';
  const page = '/studios/game?game=project-a';
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  try {
    saveAuthPendingDraft({ action: 'start_session', returnTo: page, instruction, autoResume: true });
    expect(readAuthPendingDraft()?.autoResume).toBe(true);
    armGuestStudioAutoSubmit('game');
    saveUpgradeIntent({ hookId: 'agent_media_gate', entryId: 'saved' }, 'agent_media_sign_in');
    const Subscriber = () => {
      const { account } = useAccountSummary();
      return <div>{account?.plan} {account?.balance}</div>;
    };
    const container = document.createElement('div');
    for (const outcome of ['success', 'cancel']) {
      window.history.replaceState({}, '', page + '&billingReturn=1&outcome=' + outcome);
      consumeBillingReturn(clearUpgradeIntent);
      expect(window.location.search).toBe('?game=project-a&outcome=' + outcome);
      expect(readAuthPendingDraft()?.instruction).toBe(instruction);
      expect(readAuthPendingDraft()?.autoResume).toBeFalsy();
      expect(hasPendingGuestStudioAutoSubmit('game')).toBe(false);
      expect(peekUpgradeIntent()).toBeNull();
      hooks.request.mockImplementation(async (route: string) => ({
        authenticated: true, user: { id: 'user' },
        billing: route === 'account/summary?refresh=true' ? { plan: 'plus', balanceUsd: 12.18 } : { plan: 'free', balanceUsd: 20 },
      }));
      root = createRoot(container);
      await act(async () => root!.render(<Subscriber />));
      expect(container.textContent).toBe('plus 12.18');
      expect(hooks.request.mock.calls.every(([route, method]) => route === 'account/summary?refresh=true' && !method)).toBe(true);
      act(() => root!.unmount());
      root = undefined;
      resetAccountSummaryCacheForTest();
    }
  } finally {
    clearAuthPendingDraft();
    resetUpgradeIntent();
    setPrivateSwrIdentity(null);
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    window.history.replaceState({}, '', original);
    vi.unstubAllGlobals();
  }
});

it.each([
  ['0.2000', '$0.20'],
  ['0.0674', '$0.07'],
  ['0.005', '$0.01'],
  ['0.0049', '<$0.01'],
])('formats signup credit %s like the wallet and keeps billing actions available', async (amount, formatted) => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const openFreeImages = vi.fn();
  const openExternal = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    hooks.request.mockResolvedValue({
      authenticated: true, authMode: 'oidc', user: { id: 'test-new-user' },
      billing: {
        plan: 'free', balanceUsd: amount, signupGrantUsage: {
          enabled: true, status: 'active', balanceUsd: amount, expiresAt: null, defaultImageModelId: 'image-rule',
          models: [{ publicModelId: 'image-rule', modelId: 'configured-image', requestKind: 'image_generations' }],
        },
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} openFreeImages={openFreeImages} /></I18nProvider>));
    expect(container.querySelector('.om-account-balance-value')?.textContent).toBe(formatted);
    expect(container.querySelector('.om-account-bonus-copy')?.textContent).toBe(`Sign-in trial credit granted, ${formatted}`);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="subscription-login-bonus-cta"]')?.click());
    expect(openFreeImages).toHaveBeenCalledExactlyOnceWith('configured-image');
    const subscription = container.querySelector('[data-testid="subscription-current-plan"]')!;
    const balance = container.querySelector('[data-testid="subscription-available-balance"]')!;
    expect(subscription.compareDocumentPosition(balance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const upgrade = [...subscription.querySelectorAll('button')].find(item => item.textContent === 'Go to upgrade')!;
    await act(async () => upgrade.click());
    expect(new URL(String(openExternal.mock.calls[0]?.[0])).searchParams.get('billing')).toBe('plan');
    openExternal.mockClear();
    const recharge = [...balance.querySelectorAll('button')].find(item => item.textContent === 'Go to top up')!;
    await act(async () => recharge.click());
    const url = new URL(String(openExternal.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/auth/upgrade-handoff');
    expect(url.searchParams.get('billing')).toBe('recharge');
    expect(url.searchParams.get('targetPath')).toBe('/dashboard');
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    openExternal.mockRestore();
  }
});

it.each(['ultra_400', 'ultra', 'ultra_annual'])('hides Go to upgrade for top-tier plan %s while keeping top-up and Manage subscription (OPEND-8320)', async planTier => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  try {
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'test-ultra-user', email: 'ultra@example.test' },
      billing: {
        plan: planTier,
        balanceUsd: '50.00',
        signupGrantUsage: {
          enabled: true,
          status: 'active',
          balanceUsd: '0.00',
          expiresAt: null,
          defaultImageModelId: null,
          models: [],
        },
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));
    const subscription = container.querySelector('[data-testid="subscription-current-plan"]')!;
    const balance = container.querySelector('[data-testid="subscription-available-balance"]')!;
    const planTitle = subscription.querySelector('h3')?.textContent ?? '';
    expect(planTitle).not.toContain('_');
    expect(planTitle).toBe(planTier === 'ultra_400' ? 'Ultra 400' : planTier === 'ultra_annual' ? 'Ultra Annual' : 'Ultra');
    expect([...subscription.querySelectorAll('button')].find(item => item.textContent === 'Go to upgrade')).toBeUndefined();
    expect([...balance.querySelectorAll('button')].find(item => item.textContent === 'Go to top up')).toBeDefined();
    expect([...container.querySelectorAll('button')].find(item => item.textContent === 'Manage subscription')).toBeDefined();
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('passes live team expectedExternalWorkspaceId when clicking Manage subscription and updates hosted store on workspace switch (OPEND-8380)', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const popup = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window);
  try {
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'u1', appUserId: 'app-u1', email: 'team@example.test' },
      activeWorkspace: {
        id: 'ws-team-local',
        slug: 'team-ws',
        name: 'Team WS',
        role: 'owner',
        externalWorkspaceId: 'ws_team_ext',
        workspaceType: 'team',
      },
      workspaces: [
        { id: 'ws-personal-local', slug: 'personal', name: 'Personal', role: 'owner', externalWorkspaceId: 'ws_personal_ext', workspaceType: 'personal' },
        { id: 'ws-team-local', slug: 'team-ws', name: 'Team WS', role: 'owner', externalWorkspaceId: 'ws_team_ext', workspaceType: 'team' },
      ],
      billing: { plan: 'pro', balanceUsd: '20.00' },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));

    // Even if module-global hostedSubscriptionAccount is temporarily cleared (e.g. cross-tab storage event),
    // Manage subscription must still carry the active team workspace from the live rendered account.
    setHostedSubscriptionAccount(null);
    const manage = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === 'Manage subscription')!;
    await act(async () => manage.click());
    expect(popup).toHaveBeenCalledTimes(1);
    const url = new URL(String(popup.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/auth/upgrade-handoff');
    expect(url.searchParams.get('requireAuth')).toBe('1');
    expect(url.searchParams.get('expectedAppUserId')).toBe('app-u1');
    expect(url.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_team_ext');

    // syncHostedActiveWorkspace immediately updates the hosted subscription store before async refetch settles.
    act(() => {
      syncHostedActiveWorkspace({
        id: 'ws-personal-local',
        slug: 'personal',
        name: 'Personal',
        role: 'owner',
        externalWorkspaceId: 'ws_personal_ext',
        workspaceType: 'personal',
      });
    });
    expect(getHostedSubscriptionAccount()?.activeWorkspace?.externalWorkspaceId).toBe('ws_personal_ext');
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    popup.mockRestore();
  }
});

it('disables upgrade and top-up actions with an owner-only notice for team non-owner members on /settings/subscription (OPEND-8677)', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const popup = vi.spyOn(window, 'open').mockReturnValue({ opener: window } as unknown as Window);
  try {
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'u1', appUserId: 'app-u1', email: 'member@example.test' },
      activeWorkspace: {
        id: 'ws-team-local',
        slug: 'team-plus',
        name: 'Team plus',
        role: 'editor',
        externalWorkspaceId: 'ws_team_plus',
        workspaceType: 'team',
      },
      workspaces: [
        { id: 'ws-personal-local', slug: 'personal', name: 'Personal', role: 'owner', externalWorkspaceId: 'ws_personal', workspaceType: 'personal' },
        { id: 'ws-team-local', slug: 'team-plus', name: 'Team plus', role: 'editor', externalWorkspaceId: 'ws_team_plus', workspaceType: 'team' },
      ],
      billing: {
        plan: 'free',
        balanceUsd: '0.00',
        signupGrantUsage: {
          enabled: true,
          status: 'active',
          balanceUsd: '0.00',
          expiresAt: null,
          defaultImageModelId: null,
          models: [],
        },
      },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));

    const notice = container.querySelector('[data-testid="subscription-billing-permission-notice"]');
    expect(notice?.textContent).toContain('Only the workspace owner can top up credits or update billing.');

    const upgradeBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes('Go to upgrade'));
    const topUpBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes('Go to top up'));
    const manageBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.includes('Manage subscription'));
    expect(upgradeBtn?.disabled).toBe(true);
    expect(topUpBtn?.disabled).toBe(true);
    expect(manageBtn).toBeUndefined();

    await act(async () => {
      upgradeBtn?.click();
      topUpBtn?.click();
    });
    expect(popup).not.toHaveBeenCalled();
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    popup.mockRestore();
  }
});

it('auto-refreshes subscription plan and balance when switching workspaces on /settings/subscription (OPEND-8677)', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  try {
    let active: 'team' | 'personal' = 'team';
    hooks.request.mockImplementation(async (path: string) => {
      if (path.startsWith('account/summary')) {
        return active === 'team'
          ? {
              authenticated: true,
              authMode: 'oidc',
              user: { id: 'u1', appUserId: 'app-u1', email: 'member@example.test' },
              activeWorkspace: {
                id: 'ws-team-local',
                slug: 'team-plus',
                name: 'Team plus',
                role: 'editor',
                externalWorkspaceId: 'ws_team_plus',
                workspaceType: 'team',
              },
              billing: { plan: 'free', balanceUsd: '0.00' },
            }
          : {
              authenticated: true,
              authMode: 'oidc',
              user: { id: 'u1', appUserId: 'app-u1', email: 'member@example.test' },
              activeWorkspace: {
                id: 'ws-personal-local',
                slug: 'personal',
                name: 'Personal',
                role: 'owner',
                externalWorkspaceId: 'ws_personal',
                workspaceType: 'personal',
              },
              billing: { plan: 'ultra_400', balanceUsd: '1997.11' },
            };
      }
      return {};
    });

    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));

    expect(container.querySelector('[data-testid="subscription-current-plan"]')?.textContent).toContain('Free plan');
    expect(container.querySelector('[data-testid="subscription-available-balance"]')?.textContent).toContain('$0.00');

    active = 'personal';
    await act(async () => {
      syncHostedActiveWorkspace({
        id: 'ws-personal-local',
        slug: 'personal',
        name: 'Personal',
        role: 'owner',
        externalWorkspaceId: 'ws_personal',
        workspaceType: 'personal',
      });
    });

    expect(container.querySelector('[data-testid="subscription-current-plan"]')?.textContent).toContain('Ultra');
    expect(container.querySelector('[data-testid="subscription-available-balance"]')?.textContent).toContain('$1,997.11');
    expect(container.querySelector('[data-testid="subscription-billing-permission-notice"]')).toBeNull();
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
  }
});

it('keeps the plain Go to upgrade fallback button on Subscription for Free users without signup grant and hides it for Team non-Owners', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const openExternal = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'free-no-grant-user' },
      activeWorkspace: { id: 'ws-personal', name: 'Personal', workspaceType: 'personal', role: 'owner' },
      billing: { plan: 'free', balanceUsd: '0.00' },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));
    expect(container.querySelector('[data-guide="upgrade"]')).toBeNull();
    const upgradeBtn = container.querySelector<HTMLButtonElement>('[data-testid="subscription-plan-upgrade-cta"]');
    expect(upgradeBtn).not.toBeNull();
    await act(async () => upgradeBtn!.click());
    expect(openExternal).toHaveBeenCalledOnce();
    const openedUrl = new URL(String(openExternal.mock.calls[0]?.[0]), window.location.origin);
    expect(openedUrl.searchParams.get('billing')).toBe('plan');
    expect(openedUrl.searchParams.get('od_entry_source')).toBe('settings_subscription');
    expect(openedUrl.searchParams.get('recommendedPlan') ?? openedUrl.searchParams.get('plan')).toBe('plus');

    // Team non-Owner without signup grant should not see the upgrade button
    await act(async () => root!.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'team-member-user' },
      activeWorkspace: { id: 'ws-team', name: 'Acme', workspaceType: 'team', role: 'member' },
      billing: { plan: 'free', balanceUsd: '0.00' },
    });
    const teamContainer = document.createElement('div');
    document.body.append(teamContainer);
    root = createRoot(teamContainer);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings subscription openProviders={() => {}} /></I18nProvider>));
    expect(teamContainer.querySelector('[data-testid="subscription-plan-upgrade-cta"]')).toBeNull();
  } finally {
    await act(async () => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    openExternal.mockRestore();
  }
});

it('keeps a hosted redirect busy until departure and recovers from a cancelled navigation', async () => {
  setCachedCloudDisklessMode(true);
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  try {
    const page = await open({ state: 'signed-out' });
    vi.useFakeTimers();
    const login = button(page, 'Sign in now') as HTMLButtonElement;
    await act(async () => login.click());
    expect(login.getAttribute('aria-busy')).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); login.click(); });
    expect(assign).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(login.disabled).toBe(false);
    expect(document.body.textContent).toContain('Could not start sign-in');
    await act(async () => login.click());
    expect(assign).toHaveBeenCalledTimes(2);
    await act(async () => { simulateBrowserEvent(window, new Event('pagehide')); });
    expect(login.disabled).toBe(false);
  } finally {
    vi.useRealTimers();
    assign.mockRestore();
    setCachedCloudDisklessMode(null);
  }
});

it('keeps a failed account read retryable and reports success only after the retry settles', async () => {
  const read = Promise.withResolvers<AccountSummary>();
  hooks.request.mockRejectedValueOnce(new Error('Offline'));
  const page = await open({ state: 'signed-out' });
  const retry = page.querySelector<HTMLButtonElement>('.om-empty-state-btn')!;
  hooks.request.mockClear().mockReturnValueOnce(read.promise);
  await act(async () => { retry.click(); retry.click(); });
  expect(retry.disabled).toBe(true);
  expect(retry.getAttribute('aria-busy')).toBe('true');
  expect(hooks.request).toHaveBeenCalledTimes(1);
  await act(async () => read.reject(new Error('Offline')));
  expect(retry.disabled).toBe(false);
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Could not load settings');
  await act(async () => retry.click());
  expect(document.body.textContent).toContain('Account refreshed');
  expect(button(page, 'Sign in now')).toBeTruthy();
});
