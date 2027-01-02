// @vitest-environment happy-dom
import React, { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { cleanupMounted, mountHost, trackedRoot } from '../components/ui/mountHost.testHelpers';
import { ensureLocaleNamespaces, I18nProvider, LOCALE_STORAGE_KEY, translate, type Locale } from '../i18n/I18n';
import { safeSessionStorage } from '../utils/safeStorage';
import { readStudioUiPreferences } from '../utils/studioUiPreferences';
import { ApplicationAccountMenu, readWorkspaceHandoffTarget, workspaceSwitchExitHref } from './ApplicationChrome';
import {
  clearRecoveredWorkspaceDraft,
  readRecoveredWorkspaceDraft,
  registerWorkspaceSwitchDirtyCheck,
  stashRecoveredWorkspaceDraft,
} from '../../../shared/workspace-switch-guard';
import { getHostedAccountState, resetAccountSummaryCacheForTest } from './AccountSettings';
import { subscribePrivateCacheInvalidation } from './swrCache';
import { BLACK_FRIDAY_ENDS_AT, BLACK_FRIDAY_STARTS_AT } from './campaignAttribution';
import { SettingsCenter } from './SettingsCenter';
import { resetMotionTrackingForTests } from './tracking';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';
import { SOURCE_UPDATE_COMMAND, SourceUpdateNotice } from './SourceUpdateNotice';
import { gatewayRequest } from './gatewayClient';
import { reportYearEndClick, reportYearEndView, reportYearEndViewV2 } from './yearEndTracking';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { consumeExternalCheckoutPending } from './entitlementModalBus';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

const accountHook = vi.hoisted(() => ({
  account: null as Record<string, unknown> | null,
  syncIdentity: vi.fn(),
  resetIdentity: vi.fn(),
  refresh: vi.fn(async () => {}),
  tracertEnabled: false,
}));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({ openHome: vi.fn(), openLibrary: vi.fn(), switchingDisabled: false, navigationCollapsed: false }) }));
// Keep the real module surface so header sign-out exercises the real signOutHostedAccount path,
// while the summary hook stays test-controlled.
vi.mock('./AccountSettings', async importOriginal => ({
  ...await importOriginal<typeof import('./AccountSettings')>(),
  useAccountSummary: () => ({ account: accountHook.account, refresh: accountHook.refresh }),
  AccountSettings: () => null,
  buildLoginUrl: () => '/auth/login',
}));
vi.mock('./tracertClient', () => ({
  captureTracertEvent: vi.fn(),
  configureTracert: vi.fn(),
  flushTracert: vi.fn(async () => {}),
  getTracertStatus: () => ({ configured: false, enabled: accountHook.tracertEnabled, loaded: false, pendingOps: 0 }),
  isTracertEnabled: () => accountHook.tracertEnabled,
  resetTracertForTests: vi.fn(),
  setTracertEnabled: vi.fn(),
  setTracertIdentityResetListener: vi.fn(),
  syncTracertIdentity: accountHook.syncIdentity,
  resetTracertIdentity: accountHook.resetIdentity,
}));
vi.mock('./ModelSwitcher', () => ({ ModelSwitcher: () => null }));
vi.mock('./GitHubLink', () => ({ GitHubLink: () => null }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ version: 'test' })) }));
const checkoutMock = vi.hoisted(() => ({ mark: vi.fn(), hook: vi.fn() }));
vi.mock('./entitlementAttribution', async importOriginal => ({
  ...(await importOriginal<typeof import('./entitlementAttribution')>()),
  useCheckoutReturnRefresh: (...args: unknown[]) => { checkoutMock.hook(...args); return checkoutMock.mark; },
}));
// Year-End and v2 reporters keep their real behaviour; the spies only read what was reported.
vi.mock('./yearEndTracking', async importOriginal => {
  const actual = await importOriginal<typeof import('./yearEndTracking')>();
  return { ...actual, reportYearEndView: vi.fn(actual.reportYearEndView), reportYearEndClick: vi.fn(actual.reportYearEndClick), reportYearEndViewV2: vi.fn(actual.reportYearEndViewV2) };
});
vi.mock('./trackingV2', async importOriginal => {
  const actual = await importOriginal<typeof import('./trackingV2')>();
  return {
    ...actual,
    isTrackingV2Active: vi.fn(() => true),
    trackV2ElementViewedWithEntryId: vi.fn((props: { entry_id?: string }) => ({ status: 'queued' as const, entryId: props.entry_id })),
    trackV2ElementClicked: vi.fn(actual.trackV2ElementClicked),
  };
});

beforeEach(() => {
  accountHook.account = null;
  accountHook.tracertEnabled = false;
  accountHook.syncIdentity.mockClear();
  accountHook.resetIdentity.mockClear();
  accountHook.refresh.mockClear();
  resetAccountSummaryCacheForTest();
  localStorage.clear();
  sessionStorage.clear();
  delete window.google;
  resetMotionTrackingForTests();
  vi.mocked(gatewayRequest).mockReset();
  vi.mocked(gatewayRequest).mockImplementation(async () => ({ version: 'test' }));
  history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanupMounted();
  accountHook.account = null;
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.themePreference;
  delete window.google;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const click = async (element: Element | null) => { expect(element).not.toBeNull(); act(() => (element as HTMLElement).click()); await settle(); };

it.each([
  ['pro', '12.00', null],
  ['pro', '1', 'Balance $1.00'],
  ['pro', '0.20', 'Balance $0.20'],
  ['free', '0.04', null],
  ['free', '0.03', 'Balance $0.03'],
  ['free', '0', 'Balance depleted'],
  ['pro', null, null],
])('shows a wallet notice for %s at %s only when low or depleted', async (plan, balance, expected) => {
  accountHook.account = { state: 'signed-in', plan, balance, user: { name: 'Finn' } };
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={vi.fn()} /></I18nProvider>);
  await settle();
  const trigger = document.querySelector('.om-account-trigger')!;
  expect(trigger.getAttribute('aria-label')).toBe('Account menu');
  expect(trigger.getAttribute('aria-description')).toBe(expected);
  expect(trigger.textContent).toBe((expected ?? '') + 'F');
  expect(Boolean(trigger.querySelector('svg[data-share]'))).toBe(balance !== null);
  expect(Boolean(trigger.querySelector('circle'))).toBe(balance === '0');
});

it('keeps quota and wallet signals separate when the plan is exhausted but funds remain', async () => {
  accountHook.account = { state: 'signed-in', plan: 'pro', balance: '2.50', quota: { remainingPercent: 0 }, user: { name: 'Finn' } };
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={vi.fn()} /></I18nProvider>);
  await settle();
  const trigger = document.querySelector('.om-account-trigger')!;
  expect(trigger.textContent).toBe('F');
  expect(trigger.querySelector('svg[data-share="0"]')).not.toBeNull();
  expect(trigger.querySelector('circle')).toBeNull();
});

it('refreshes billing on sign-in and return, not on each SPA route change', async () => {
  accountHook.account = { state: 'signed-in' };
  const container = document.createElement('div');
  document.body.append(container);
  const root = trackedRoot(container);
  const openSettings = () => {};
  const render = (trackingPage: 'explore' | 'studio') => {
    act(() => root.render(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} trackingPage={trackingPage} /></I18nProvider>));
  };
  render('explore');
  expect(accountHook.refresh.mock.calls).toEqual([[true, true]]);
  render('studio');
  expect(accountHook.refresh.mock.calls).toEqual([[true, true]]);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Both events request the automatic coalescing path, not an explicit read.
  expect(accountHook.refresh.mock.calls).toEqual([[true, true], [true, true], [true, true]]);
});

it.each(['header', 'sidebar'] as const)('requests fresh billing only when opening the signed-in cloud %s menu', async variant => {
  setCachedCloudDisklessMode(true);
  try {
    accountHook.account = { state: 'signed-in', balance: '18.50' };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu variant={variant} settings={null} openSettings={() => {}} trackingPage="studio" /></I18nProvider>);
    accountHook.refresh.mockClear();
    const trigger = document.querySelector('.om-account-trigger');
    await click(trigger);
    expect(accountHook.refresh).toHaveBeenCalledExactlyOnceWith(true, false);
    await click(trigger);
    expect(accountHook.refresh).toHaveBeenCalledOnce();
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('switches the shared locale from the account submenu and keeps settings in sync', async () => {
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings="general" openSettings={() => {}} /><SettingsCenter section="general" onSection={() => {}} openConnections={() => {}} /></I18nProvider>);
  await click(document.querySelector('[aria-label="Account menu"]'));
  const language = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Language'))!;
  act(() => { language.focus(); language.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  await settle();
  expect(document.querySelector('[role="menu"][aria-label="Language"]')).not.toBeNull();
  await click([...document.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === '简体中文')!);
  expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
  expect(document.documentElement.lang).toBe('zh-CN');
  expect(document.querySelector('.om-preference-control')?.textContent).toContain('简体中文');
  expect(document.querySelector('.om-settings-main')?.getAttribute('aria-label')).toBe('通用');
  await click(document.querySelector('[aria-label="账户菜单"]'));
  const translatedLanguage = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('语言'))!;
  await click(translatedLanguage);
  expect(document.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toBe('简体中文');
});

it('uses the same support destinations in the account menu and settings resources with standalone fallbacks', async () => {
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings="help" openSettings={() => {}} /><SettingsCenter section="help" onSection={() => {}} openConnections={() => {}} /></I18nProvider>);
  await settle();
  await click(document.querySelector('[aria-label="Account menu"]'));
  for (const [label, href] of [["What's new", 'https://open-design.ai/updates/'], ['Feedback', 'https://github.com/nexu-io/openmotion/issues/new/choose']]) {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('a')].filter(link => link.textContent === label);
    expect(links).toHaveLength(2);
    expect(links.every(link => link.href === href && link.target === '_blank' && link.rel.includes('noopener'))).toBe(true);
    expect(links.some(link => link.getAttribute('role') === 'menuitem')).toBe(true);
    expect(links.some(link => link.closest('.om-settings-main'))).toBe(true);
  }
  const helpLink = [...document.querySelectorAll<HTMLAnchorElement>('.om-account-menu a[role="menuitem"]')].find(link => link.textContent === 'Help');
  expect(helpLink?.href).toBe('https://open-design.ai/help/');
});

it.each([
  ['header', 'en', '/updates/', '/help/'],
  ['sidebar', 'en', '/updates/', '/help/'],
  ['header', 'zh-CN', '/zh/updates/', '/zh/help/'],
  ['sidebar', 'zh-CN', '/zh/updates/', '/zh/help/'],
  ['header', 'ja', '/ja/updates/', '/ja/help/'],
  ['sidebar', 'pt-BR', '/pt-br/updates/', '/pt-br/help/'],
] as const)(
  'routes %s account menu What\'s new and Help to same-origin merged-site paths for %s (OPEND-8210)',
  async (variant, locale, updatesPath, helpPath) => {
    await ensureLocaleNamespaces(locale as Locale, ['core']);
    const mergedOrigin = 'https://merged.example.test';
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: mergedOrigin,
      pagePrefix: '/studio',
      apiPrefix: '/studio/_api/site',
      authPrefix: '/studio/_api/game',
      assetPrefix: '/studio-assets/game/build',
    }));
    resetPublicBaseCache();
    accountHook.account = {
      state: 'signed-in',
      authMode: 'oidc',
      user: { name: 'Ada', email: 'ada@example.test' },
    };
    mountHost(
      <I18nProvider initialLocale={locale as Locale}>
        <ApplicationAccountMenu variant={variant} settings={null} openSettings={() => {}} />
      </I18nProvider>,
    );
    await settle();
    await click(document.querySelector('.om-account-trigger'));
    const menuLinks = [...document.querySelectorAll<HTMLAnchorElement>('.om-account-menu a[role="menuitem"]')];
    const updatesLabel = translate(locale as Locale, "What's new");
    const helpLabel = translate(locale as Locale, 'Help');
    const updatesLink = menuLinks.find(link => link.textContent === updatesLabel);
    const helpLink = menuLinks.find(link => link.textContent === helpLabel);
    expect(updatesLink?.href).toBe(`${mergedOrigin}${updatesPath}`);
    expect(updatesLink?.target).toBe('_blank');
    expect(updatesLink?.rel).toContain('noopener');
    expect(helpLink?.href).toBe(`${mergedOrigin}${helpPath}`);
    expect(helpLink?.target).toBe('_blank');
    expect(helpLink?.rel).toContain('noopener');
    expect(menuLinks.some(link => link.href.includes('github.com/nexu-io/openmotion/releases'))).toBe(false);
  },
);

it('switches the theme from the appearance submenu without navigating to settings', async () => {
  const openSettings = vi.fn();
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} /></I18nProvider>);
  const avatar = document.querySelector('[aria-label="Account menu"]');
  const appearance = () => document.querySelector<HTMLElement>('.om-account-menu [role="menuitem"][aria-haspopup="menu"] .om-menu-label')!
    .closest<HTMLElement>('[role="menuitem"]')!;
  const submenu = () => document.querySelector('[role="menu"][aria-label="Appearance"]');
  const light = () => [...submenu()!.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === 'Light')!;

  await click(avatar);
  expect(appearance().textContent).toBe('AppearanceDark');
  act(() => {
    appearance().focus();
    appearance().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  await settle();
  expect(submenu()?.querySelector('[aria-checked="true"]')?.textContent).toBe('Dark');
  expect([...submenu()!.querySelectorAll('[role="menuitemradio"]')].map(item => item.textContent)).toEqual(['Light', 'Dark', 'System']);
  await click(light());

  expect(openSettings).not.toHaveBeenCalled();
  expect(document.documentElement.dataset.theme).toBe('paper');
  expect(readStudioUiPreferences().theme).toBe('light');
  await click(avatar);
  expect(appearance().textContent).toBe('AppearanceLight');
  await click(appearance());
  expect(light().getAttribute('aria-checked')).toBe('true');
});

it('checks response.ok before suppressing One Tap and broadcasting sign-out from the header menu', async () => {
  accountHook.account = {
    state: 'signed-in',
    authMode: 'oidc',
    userId: 'om_u1',
    appUserId: 'usr_app_1',
    user: { name: 'Ada', email: 'ada@example.test' },
    consoleUrl: 'https://open-design.ai/cloud',
  };
  const disableAutoSelect = vi.fn();
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(),
        prompt: vi.fn(),
        disableAutoSelect,
        cancel: vi.fn(),
      },
    },
  };
  const openSettings = vi.fn();
  const accountChanged = vi.fn();
  window.addEventListener('motion:account-changed', accountChanged);

  try {
    // 1. Failed logout (HTTP 500) must NOT suppress One Tap or dispatch motion:account-changed
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'failed' }), { status: 500 })));
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} /></I18nProvider>);
    await click(document.querySelector('[aria-label="Account menu"]'));
    const signOutFailed = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Sign out'))!;
    await click(signOutFailed);
    expect(sessionStorage.getItem('od_onetap_suppressed_once')).toBeNull();
    expect(disableAutoSelect).not.toHaveBeenCalled();
    expect(accountChanged).not.toHaveBeenCalled();
    expect(getHostedAccountState()).toBeNull();
    expect(openSettings).toHaveBeenCalledWith('account');

    // 2. Confirmed logout (HTTP 200) writes od_onetap_suppressed_once, disables auto-select, and dispatches motion:account-changed
    openSettings.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true }, { status: 200 })));
    await click(document.querySelector('[aria-label="Account menu"]'));
    const signOutOk = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Sign out'))!;
    await click(signOutOk);
    expect(sessionStorage.getItem('od_onetap_suppressed_once')).toBe('1');
    expect(disableAutoSelect).toHaveBeenCalledTimes(1);
    // The full confirmed sign-out chain runs once: hosted account cleared, then the
    // single motion:account-changed broadcast that downstream stores listen to.
    expect(getHostedAccountState()).toBe('signed-out');
    expect(accountChanged).toHaveBeenCalledTimes(1);
    expect(openSettings).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', accountChanged);
  }
});

it('binds the sign-out click to the displayed account when the cookie has switched owners', async () => {
  accountHook.account = { state: 'signed-in', authMode: 'oidc', userId: 'local-a', appUserId: 'app+a', user: { name: 'A' } };
  const logout = vi.fn(async () => Response.json({ code: 'ACCOUNT_MISMATCH' }, { status: 409 }));
  vi.stubGlobal('fetch', logout);
  vi.mocked(gatewayRequest).mockResolvedValue({ authenticated: true, user: { id: 'local-b', appUserId: 'app-b' } });
  const openSettings = vi.fn();
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} /></I18nProvider>);
  await click(document.querySelector('[aria-label="Account menu"]'));
  await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Sign out'))!);
  expect(logout).toHaveBeenCalledExactlyOnceWith('/auth/logout', {
    method: 'POST', credentials: 'same-origin', headers: { 'x-expected-app-user-id': 'app%2Ba' },
  });
  expect(gatewayRequest).toHaveBeenCalledWith('account/summary');
  expect(accountHook.resetIdentity).not.toHaveBeenCalled();
  expect(safeSessionStorage()!.getItem('od_onetap_suppressed_once')).toBeNull();
  expect(openSettings).not.toHaveBeenCalled();
});

it('syncs canonical appUserId and externalWorkspaceId to tracking and resets identity on sign-out', async () => {
  accountHook.account = {
    state: 'signed-in',
    userId: 'local-uuid-1',
    appUserId: 'amr-app-user-42',
    authMode: 'oidc',
    plan: 'plus',
    billingUnavailable: false,
    user: { name: 'Ada', email: 'ada@example.test' },
    activeWorkspace: {
      id: 'local-ws-1',
      slug: 'personal',
      name: 'Personal',
      role: 'owner',
      externalWorkspaceId: 'amr-ws-99',
    },
  };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));

  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
  await settle();

  expect(accountHook.syncIdentity).toHaveBeenCalledWith({
    signedIn: true,
    userId: 'amr-app-user-42',
    workspaceId: 'amr-ws-99',
    workspaceRole: 'owner',
    planTier: 'plus',
  });

  await click(document.querySelector('[aria-label="Account menu"]'));
  const signOutItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('Sign out'))!;
  await click(signOutItem);

  expect(accountHook.resetIdentity).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

it('rotates browser tracking device_id through ApplicationAccountMenu when a PostHog-only session expires', async () => {
  accountHook.tracertEnabled = false;
  const initialDeviceId = getBrowserTrackingDeviceId();
  accountHook.account = {
    state: 'signed-in',
    userId: 'local-uuid-2',
    appUserId: 'amr-app-user-expired',
    authMode: 'oidc',
    plan: 'plus',
    billingUnavailable: false,
    user: { name: 'Ada', email: 'ada@example.test' },
    activeWorkspace: {
      id: 'local-ws-2',
      slug: 'personal',
      name: 'Personal',
      role: 'owner',
      externalWorkspaceId: 'amr-ws-expired',
    },
  };

  const host = document.createElement('div');
  document.body.append(host);
  const root = trackedRoot(host);
  act(() => {
    root.render(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={() => {}} />
      </I18nProvider>,
    );
  });
  await settle();
  expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);

  // Session expires without clicking Sign out (account transitions to signed-out).
  accountHook.account = {
    state: 'signed-out',
    authMode: 'oidc',
    activeWorkspace: null,
  };
  act(() => {
    root.render(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={() => {}} />
      </I18nProvider>,
    );
  });
  await settle();
  host.remove();

  const rotatedDeviceId = getBrowserTrackingDeviceId();
  expect(rotatedDeviceId).toBeTruthy();
  expect(rotatedDeviceId).not.toBe(initialDeviceId);
});

it('shows SourceUpdateNotice when /api/update/status reports an update, applies it, copies command, and dismisses per commit', async () => {
  const onNotify = vi.fn();
  const writeText = vi.fn(async () => {});
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  vi.mocked(gatewayRequest).mockImplementation(async (path: string, method?: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'update_available',
        checked: true,
        updateAvailable: true,
        currentCommit: '1111111abcdef',
        remoteCommit: '2222222fedcba',
      };
    }
    if (path === 'update/apply' && method === 'POST') {
      return {
        status: 'updated',
        updated: true,
        restartRequired: true,
        previousCommit: '1111111abcdef',
        currentCommit: '2222222fedcba',
      };
    }
    return { version: 'test' };
  });

  try {
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice onNotify={onNotify} />
      </I18nProvider>,
    );
    await settle();

    expect(gatewayRequest).toHaveBeenCalledWith('update/status?automatic=1');
    const notice = document.querySelector<HTMLElement>('.om-header-update-notice');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('Update available');
    // Registered ri-arrow-up-line glyph (must not fall back to ri-question-line)
    expect(notice?.querySelector('.om-header-update-icon path')?.getAttribute('d')).toContain('M13.0001 7.82843V20');

    // Copy update command button copies `npm run update`
    await click(notice!.querySelector('button[aria-label="Copy update command"]'));
    expect(writeText).toHaveBeenCalledWith(SOURCE_UPDATE_COMMAND);
    expect(onNotify).toHaveBeenCalledWith(`Copied update command: ${SOURCE_UPDATE_COMMAND}`, 'info');

    // Click Update -> calls POST update/apply and transitions to Restart to apply
    await click(notice!.querySelector('button.om-header-update-action'));
    expect(gatewayRequest).toHaveBeenCalledWith('update/apply', 'POST');
    expect(notice?.getAttribute('data-phase')).toBe('applied');
    expect(notice?.textContent).toContain('Restart to apply');
    expect(onNotify).toHaveBeenCalledTimes(1);

    // Dismissing stores remoteCommit in sessionStorage so remount stays quiet for the same commit
    await click(notice!.querySelector('button[aria-label="Dismiss"]'));
    expect(document.querySelector('.om-header-update-notice')).toBeNull();

    cleanupMounted();
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice onNotify={onNotify} />
      </I18nProvider>,
    );
    await settle();
    expect(document.querySelector('.om-header-update-notice')).toBeNull();
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
  }
});

it('keeps SourceUpdateNotice hidden when local checkout is already up to date or auto-update is disabled', async () => {
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return { status: 'up_to_date', checked: true, updateAvailable: false };
    }
    return { version: 'test' };
  });

  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();

  cleanupMounted();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return { status: 'disabled', checked: false, updateAvailable: false, reason: 'disabled_by_env' };
    }
    return { version: 'test' };
  });
  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();
});

it('re-shows SourceUpdateNotice on a new session when skipped_ttl reports differing cached commits, and stays hidden when commits match', async () => {
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'skipped_ttl',
        checked: false,
        updateAvailable: false,
        currentCommit: 'aaaa111',
        remoteCommit: 'bbbb222',
      };
    }
    return { version: 'test' };
  });

  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')?.textContent).toContain('Update available');

  // Matching cached commits under skipped_ttl remain hidden.
  cleanupMounted();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'skipped_ttl',
        checked: false,
        updateAvailable: false,
        currentCommit: 'bbbb222',
        remoteCommit: 'bbbb222',
      };
    }
    return { version: 'test' };
  });
  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice />
    </I18nProvider>,
  );
  await settle();
  expect(document.querySelector('.om-header-update-notice')).toBeNull();
});

it('shows Restart to apply when background update already updated disk HEAD, and shows busy toast on deferred_busy apply', async () => {
  const onNotify = vi.fn();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string, method?: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'up_to_date',
        checked: false,
        updateAvailable: false,
        restartRequired: true,
        runningCommit: '1111111aaaa',
        currentCommit: '2222222bbbb',
      };
    }
    return { version: 'test' };
  });

  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice onNotify={onNotify} />
    </I18nProvider>,
  );
  await settle();
  const restartNotice = document.querySelector<HTMLElement>('.om-header-update-notice');
  expect(restartNotice).not.toBeNull();
  expect(restartNotice?.getAttribute('data-phase')).toBe('applied');
  expect(restartNotice?.textContent).toContain('Restart to apply');
  expect(restartNotice?.querySelector('button.om-header-update-action')).toBeNull();

  // Clicking Update while active work is running notifies cleanly with deferred_busy message
  cleanupMounted();
  vi.mocked(gatewayRequest).mockImplementation(async (path: string, method?: string) => {
    if (path === 'update/status?automatic=1') {
      return {
        status: 'update_available',
        checked: true,
        updateAvailable: true,
        currentCommit: '1111111aaaa',
        remoteCommit: '3333333cccc',
      };
    }
    if (path === 'update/apply' && method === 'POST') {
      return { status: 'deferred_busy', updated: false, restartRequired: false };
    }
    return { version: 'test' };
  });
  mountHost(
    <I18nProvider initialLocale="en">
      <SourceUpdateNotice onNotify={onNotify} />
    </I18nProvider>,
  );
  await settle();
  await click(document.querySelector('button.om-header-update-action'));
  expect(onNotify).toHaveBeenCalledWith(
    'An active task is still running. Wait for it to finish, then try updating again.',
    'info',
  );
  expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('idle');
});

it('polls while a background source update is applying and transitions to restartRequired', async () => {
  vi.useFakeTimers();
  try {
    let calls = 0;
    const paths: string[] = [];
    vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
      if (path.startsWith('update/status?automatic=1')) {
        paths.push(path);
        calls += 1;
        if (calls === 1) {
          return {
            status: 'update_available',
            checked: true,
            updateAvailable: true,
            updating: true,
            currentCommit: '1111111aaaa',
            remoteCommit: '4444444dddd',
          };
        }
        return {
          status: 'up_to_date',
          checked: false,
          updateAvailable: false,
          updating: false,
          restartRequired: true,
          runningCommit: '1111111aaaa',
          currentCommit: '4444444dddd',
        };
      }
      return { version: 'test' };
    });

    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice />
      </I18nProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('applying');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    const notice = document.querySelector<HTMLElement>('.om-header-update-notice');
    expect(notice?.getAttribute('data-phase')).toBe('applied');
    expect(notice?.textContent).toContain('Restart to apply');
    expect(calls).toBe(2);
    expect(paths).toEqual(['update/status?automatic=1', 'update/status?automatic=1&poll=1']);

    // Observes a background update scheduled by the initial status check even when updating starts false
    cleanupMounted();
    let observedCalls = 0;
    vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
      if (path.startsWith('update/status?automatic=1')) {
        observedCalls += 1;
        if (observedCalls === 1) {
          return {
            status: 'update_available',
            checked: true,
            updateAvailable: true,
            currentCommit: '1111111aaaa',
            remoteCommit: '6666666ffff',
          };
        }
        if (observedCalls === 2) {
          return {
            status: 'skipped_ttl',
            checked: false,
            updateAvailable: false,
            pendingApply: true,
            updating: true,
            currentCommit: '1111111aaaa',
            remoteCommit: '6666666ffff',
          };
        }
        return {
          status: 'up_to_date',
          checked: false,
          updateAvailable: false,
          updating: false,
          restartRequired: true,
          runningCommit: '1111111aaaa',
          currentCommit: '6666666ffff',
        };
      }
      return { version: 'test' };
    });
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice />
      </I18nProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('idle');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('applying');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    const observedNotice = document.querySelector<HTMLElement>('.om-header-update-notice');
    expect(observedNotice?.getAttribute('data-phase')).toBe('applied');
    expect(observedNotice?.textContent).toContain('Restart to apply');
    expect(observedCalls).toBe(3);

    // Continues polling past 3 minutes (with 10s backoff) and recovers cleanly to idle when 10m budget expires
    cleanupMounted();
    let longCalls = 0;
    vi.mocked(gatewayRequest).mockImplementation(async (path: string) => {
      if (path.startsWith('update/status?automatic=1')) {
        longCalls += 1;
        return {
          status: 'update_available',
          checked: true,
          updateAvailable: true,
          updating: true,
          currentCommit: '1111111aaaa',
          remoteCommit: '5555555eeee',
        };
      }
      return { version: 'test' };
    });
    mountHost(
      <I18nProvider initialLocale="en">
        <SourceUpdateNotice />
      </I18nProvider>,
    );
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('applying');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('applying');
    expect(longCalls).toBeGreaterThan(36);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7 * 60_000);
    });
    expect(document.querySelector<HTMLElement>('.om-header-update-notice')?.getAttribute('data-phase')).toBe('idle');
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['free', 'Free plan', true],
  ['plus', 'Plus plan', true],
  ['max', 'Max plan', false],
  ['go_max', 'Go Max plan', false],
  ['go max', 'Go Max plan', false],
  ['go_plus', 'Go Plus plan', true],
  ['ultra_400', 'Ultra 400 plan', false],
])('keeps the header avatar bare on the %s plan and offers an upgrade in the menu only below the top plan outside campaign', async (plan, label, upgrade) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 60_000);
  try {
    accountHook.account = { state: 'signed-in', plan, user: { name: 'hui' } };
    const openSettings = vi.fn();
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={openSettings} /></I18nProvider>);
    await settle();
    expect(document.querySelector('.om-account-trigger')?.textContent).toBe('H');
    expect(document.querySelector('.om-account-trigger [data-avatar-kind="silk-mesh"]')).toBeNull();
    await click(document.querySelector('[aria-label="Account menu"]'));
    expect(document.querySelector('[role="menu"]')?.textContent).toContain(label);
    const item = document.querySelector('.om-account-upgrade');
    expect(item !== null).toBe(upgrade);
    if (item) {
      vi.mocked(gatewayRequest).mockResolvedValueOnce({ opened: true } as never);
      await click(item);
      expect(gatewayRequest).toHaveBeenCalledWith(
        'settings/account/subscription',
        'POST',
        expect.objectContaining({ hookId: 'header_pricing', studioId: 'account_menu', billing: 'plan' }),
      );
      expect(openSettings).not.toHaveBeenCalled();
    }
  } finally {
    vi.useRealTimers();
  }
});

it('renders the Year-End campaign row in the account menu during campaign, upgrades low-quota copy, and suppresses for Ultra', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  try {
    accountHook.account = { state: 'signed-in', plan: 'free', balance: '15.00', quota: { remainingPercent: 75 }, user: { name: 'hui' } };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const menu = document.querySelector('[role="menu"]')!;
    const normalRow = menu.querySelector<HTMLAnchorElement>('[data-testid="account-yearend-offer"]');
    expect(normalRow).not.toBeNull();
    expect(normalRow!.textContent).toContain('Year-End Sale');
    expect(normalRow!.textContent).toContain('10 flagships · up to 365d unlimited');
    expect(normalRow!.textContent).toContain('Up to 60% off');
    expect(normalRow!.getAttribute('data-low-quota')).toBeNull();
    expect(menu.querySelector('.om-account-upgrade')).toBeNull();

    cleanupMounted();
    accountHook.account = { state: 'signed-in', plan: 'plus', balance: '3.00', quota: { remainingPercent: 15 }, user: { name: 'hui' } };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const lowMenu = document.querySelector('[role="menu"]')!;
    const lowRow = lowMenu.querySelector<HTMLAnchorElement>('[data-testid="account-yearend-offer"]');
    expect(lowRow).not.toBeNull();
    expect(lowRow!.getAttribute('data-low-quota')).toBe('true');
    expect(lowRow!.getAttribute('data-target-plan')).toBe('pro');
    expect(lowRow!.textContent).toContain('Quota running low · Upgrade to Pro');
    expect(lowMenu.querySelector('[data-low="true"]')).not.toBeNull();

    cleanupMounted();
    accountHook.account = { state: 'signed-in', plan: 'ultra', balance: '500.00', quota: { remainingPercent: 100 }, user: { name: 'hui' } };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const ultraMenu = document.querySelector('[role="menu"]')!;
    expect(ultraMenu.querySelector('a[href*="pricing"]')).toBeNull();
    expect(ultraMenu.querySelector('.om-account-upgrade')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('offers no upgrade while billing is unavailable', async () => {
  accountHook.account = { state: 'signed-in', plan: 'free', billingUnavailable: true, user: { name: 'hui' } };
  mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
  await settle();
  await click(document.querySelector('[aria-label="Account menu"]'));
  expect(document.querySelector('.om-account-upgrade')).toBeNull();
  expect(document.querySelector('[role="menu"] a[href*="pricing"]')).toBeNull();
});

it('reports the E26 low-balance account menu exposure and click (v1 and v2) with one entry, canonical placementId, and arms the checkout return in the chrome', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  try {
    checkoutMock.mark.mockClear();
    checkoutMock.hook.mockClear();
    vi.mocked(reportYearEndView).mockClear();
    vi.mocked(reportYearEndViewV2).mockClear();
    vi.mocked(reportYearEndClick).mockClear();
    vi.mocked(trackV2ElementViewedWithEntryId).mockClear();
    vi.mocked(trackV2ElementClicked).mockClear();
    accountHook.account = { state: 'signed-in', plan: 'free', billingInterval: 'month', balance: '15.00', quota: { remainingPercent: 15 }, user: { name: 'hui' } };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" /></I18nProvider>);
    await settle();
    expect(checkoutMock.hook).toHaveBeenLastCalledWith('explore', 'header_pricing', { modality: 'all' }, { enabled: true });
    await click(document.querySelector('[aria-label="Account menu"]'));
    expect(reportYearEndView).toHaveBeenCalledTimes(1);
    const [page, area, element, view] = vi.mocked(reportYearEndView).mock.calls[0]!;
    expect([page, area, element]).toEqual(['explore', 'account_menu', 'upgrade']);
    expect(view).toMatchObject({ touchpoint_id: 'ye_06', plan_tier: 'free', plan_billing_cycle: 'monthly', offer_variant: 'low_quota', hook_id: 'user_menu_low_balance_upgrade', campaign_id: 'year_end_2026' });
    expect(vi.mocked(trackV2ElementViewedWithEntryId).mock.calls.map(([props]) => props)).toContainEqual(expect.objectContaining({
      page: 'explore', area: 'user_menu', element: 'low_balance_upgrade', hook_id: 'insufficient_balance_gate', entry_id: view.entry_id,
    }));
    const row = document.querySelector<HTMLAnchorElement>('[data-testid="account-yearend-offer"]')!;
    expect(row.getAttribute('data-placement-id')).toBe('cloud_web__user_menu__header__all__e26_low_balance_upgrade_plus');
    row.addEventListener('click', event => event.preventDefault());
    await click(row);
    expect(checkoutMock.mark).toHaveBeenCalledExactlyOnceWith(view.entry_id);
    expect(vi.mocked(trackV2ElementClicked).mock.calls.map(([props]) => props)).toContainEqual(expect.objectContaining({
      page: 'explore', area: 'user_menu', element: 'upgrade', option_value: 'low_balance_upgrade_plus', hook_id: 'insufficient_balance_gate', nav_target: 'pricing', entry_id: view.entry_id,
    }));
    const checkoutParams = new URL(row.href).searchParams;
    expect(checkoutParams.get('od_entry_source')).toBe('user_menu_low_balance_upgrade');
    expect(checkoutParams.get('od_placement_id')).toBe('cloud_web__user_menu__header__all__e26_low_balance_upgrade_plus');
    expect(checkoutParams.get('plan')).toBe('plus');
    await vi.waitFor(() => expect(reportYearEndClick).toHaveBeenCalledTimes(1));
    expect(vi.mocked(reportYearEndClick).mock.calls[0]!.slice(0, 3)).toEqual(['explore', 'account_menu', 'open_pricing']);
    expect(vi.mocked(reportYearEndClick).mock.calls[0]![3]).toMatchObject({ touchpoint_id: 'ye_06', offer_variant: 'low_quota', entry_id: view.entry_id });
  } finally {
    vi.useRealTimers();
  }
});

it('follows the Year-End account row checkout as a hosted checkout under Cloud Web, without the local account refresh', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  setCachedCloudDisklessMode(true);
  try {
    checkoutMock.mark.mockClear();
    checkoutMock.hook.mockClear();
    vi.mocked(reportYearEndView).mockClear();
    consumeExternalCheckoutPending();
    accountHook.account = { state: 'signed-in', plan: 'free', balance: '15.00', quota: { remainingPercent: 75 }, user: { name: 'hui' } };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" /></I18nProvider>);
    await settle();
    // The local listener stays off: Cloud has no settings/account refresh to read the outcome from.
    expect(checkoutMock.hook).toHaveBeenLastCalledWith('explore', 'header_pricing', { modality: 'all' }, { enabled: false });
    await click(document.querySelector('[aria-label="Account menu"]'));
    const entryId = vi.mocked(reportYearEndView).mock.calls[0]![3].entry_id;
    const row = document.querySelector<HTMLAnchorElement>('[data-testid="account-yearend-offer"]')!;
    row.addEventListener('click', event => event.preventDefault());
    await click(row);
    expect(checkoutMock.mark).not.toHaveBeenCalled();
    expect(consumeExternalCheckoutPending()).toEqual({ hookId: 'header_pricing', entryId, attribution: { studioId: 'account_menu' } });
  } finally {
    setCachedCloudDisklessMode(null);
    vi.useRealTimers();
  }
});

it('switches workspaces through a single CAS /api/account/workspaces/switch call and renders the registered workspace icon (OPEND-8266 / OPEND-8285)', async () => {
  const fetchCalls: Array<{ url: string; body: unknown }> = [];
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({
      url: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchStub);
  const accountChanged = vi.fn();
  window.addEventListener('motion:account-changed', accountChanged);
  try {
    accountHook.account = {
      state: 'signed-in',
      user: { name: 'Alice' },
      activeWorkspace: {
        id: 'ws-personal',
        slug: 'personal',
        name: 'Personal',
        role: 'owner',
        externalWorkspaceId: 'ext-personal',
        workspaceType: 'personal',
        effectiveWriteAccess: 'writable',
      },
      workspaces: [
        {
          id: 'ws-personal',
          slug: 'personal',
          name: 'Personal',
          role: 'owner',
          externalWorkspaceId: 'ext-personal',
          workspaceType: 'personal',
        },
        {
          id: 'ws-team',
          slug: 'design-squad',
          name: 'Design Squad',
          role: 'editor',
          externalWorkspaceId: 'ext-team',
          workspaceType: 'team',
        },
      ],
    };
    mountHost(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" />
      </I18nProvider>,
    );
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.querySelector('[data-odui-icon="building-line"]')).toBeNull();
    expect(menu.querySelector('[data-odui-icon="stack-line"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Invite members');
    const wsTrigger = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      el => el.textContent?.includes('Workspace'),
    );
    expect(wsTrigger).toBeTruthy();
    await click(wsTrigger);
    await settle();
    const teamItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
      el => el.textContent?.includes('Design Squad'),
    );
    expect(teamItem).toBeTruthy();
    await click(teamItem);
    await vi.waitFor(() => expect(accountChanged).toHaveBeenCalledTimes(1));
    // Single authoritative write with CAS expectedWorkspaceId; no second Design select call (OPEND-8266 review #01).
    expect(fetchCalls.filter(call => !call.url.startsWith('/motion-api/tracking'))).toEqual([
      {
        url: '/api/account/workspaces/switch',
        body: { workspaceId: 'ws-team', expectedWorkspaceId: 'ws-personal' },
      },
    ]);
  } finally {
    window.removeEventListener('motion:account-changed', accountChanged);
    vi.unstubAllGlobals();
  }
});

it('does not broadcast switch success on 409 CAS conflict and triggers silent account resync', async () => {
  const fetchStub = vi.fn(async () => new Response(JSON.stringify({ ok: false, code: 'WORKSPACE_SWITCH_CONFLICT' }), {
    status: 409,
    headers: { 'Content-Type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchStub);
  const accountChanged = vi.fn();
  const accountResync = vi.fn();
  window.addEventListener('motion:account-changed', accountChanged);
  window.addEventListener('motion:account-resync', accountResync);
  try {
    accountHook.account = {
      state: 'signed-in',
      user: { name: 'Alice' },
      activeWorkspace: {
        id: 'ws-personal',
        slug: 'personal',
        name: 'Personal',
        role: 'owner',
        externalWorkspaceId: 'ext-personal',
        workspaceType: 'personal',
        effectiveWriteAccess: 'writable',
      },
      workspaces: [
        { id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner', externalWorkspaceId: 'ext-personal', workspaceType: 'personal' },
        { id: 'ws-team', slug: 'design-squad', name: 'Design Squad', role: 'editor', externalWorkspaceId: 'ext-team', workspaceType: 'team' },
      ],
    };
    mountHost(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" />
      </I18nProvider>,
    );
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const wsTrigger = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      el => el.textContent?.includes('Workspace'),
    );
    await click(wsTrigger);
    await settle();
    const teamItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
      el => el.textContent?.includes('Design Squad'),
    );
    await click(teamItem);
    await vi.waitFor(() => expect(accountResync).toHaveBeenCalledTimes(1));
    expect(accountChanged).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('motion:account-changed', accountChanged);
    window.removeEventListener('motion:account-resync', accountResync);
    vi.unstubAllGlobals();
  }
});

it('hides Invite members when the active workspace is read-only or viewer-scoped', async () => {
  accountHook.account = {
    state: 'signed-in',
    user: { name: 'Alice' },
    activeWorkspace: {
      id: 'ws-team',
      slug: 'design-squad',
      name: 'Design Squad',
      role: 'owner',
      externalWorkspaceId: 'ext-team',
      workspaceType: 'team',
      effectiveWriteAccess: 'read_only',
    },
    workspaces: [
      {
        id: 'ws-team',
        slug: 'design-squad',
        name: 'Design Squad',
        role: 'owner',
        externalWorkspaceId: 'ext-team',
        workspaceType: 'team',
      },
    ],
  };
  mountHost(
    <I18nProvider initialLocale="en">
      <ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" />
    </I18nProvider>,
  );
  await settle();
  await click(document.querySelector('[aria-label="Account menu"]'));
  expect(document.body.textContent).not.toContain('Invite members');
});

it('prompts before switching workspace when dirty drafts exist and aborts if user cancels (review #03)', async () => {
  const fetchStub = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  const confirmStub = vi.fn(() => false);
  vi.stubGlobal('fetch', fetchStub);
  vi.stubGlobal('confirm', confirmStub);
  const unregister = registerWorkspaceSwitchDirtyCheck('test-composer', () => ({
    label: 'composer',
    text: 'Unsent prompt draft',
    attachmentCount: 1,
  }));
  try {
    accountHook.account = {
      state: 'signed-in',
      user: { name: 'Alice' },
      activeWorkspace: {
        id: 'ws-personal',
        slug: 'personal',
        name: 'Personal',
        role: 'owner',
        externalWorkspaceId: 'ext-personal',
        workspaceType: 'personal',
        effectiveWriteAccess: 'writable',
      },
      workspaces: [
        { id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner', externalWorkspaceId: 'ext-personal', workspaceType: 'personal' },
        { id: 'ws-team', slug: 'design-squad', name: 'Design Squad', role: 'editor', externalWorkspaceId: 'ext-team', workspaceType: 'team' },
      ],
    };
    mountHost(
      <I18nProvider initialLocale="en">
        <ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" />
      </I18nProvider>,
    );
    await settle();
    await click(document.querySelector('[aria-label="Account menu"]'));
    const wsTrigger = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      el => el.textContent?.includes('Workspace'),
    );
    await click(wsTrigger);
    await settle();
    const teamItem = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')).find(
      el => el.textContent?.includes('Design Squad'),
    );
    await click(teamItem);
    await settle();
    expect(confirmStub).toHaveBeenCalledTimes(1);
    const nonTrackingCalls = fetchStub.mock.calls.filter(
      (call: unknown[]) => !String(call[0]).startsWith('/motion-api/tracking'),
    );
    expect(nonTrackingCalls).toEqual([]);

    clearRecoveredWorkspaceDraft();
    stashRecoveredWorkspaceDraft({ text: 'Recovered prompt text', attachmentCount: 2, sourceOwner: 'cloud:1' });
    expect(readRecoveredWorkspaceDraft()).toMatchObject({
      text: 'Recovered prompt text',
      attachmentCount: 2,
      sourceOwner: 'cloud:1',
    });
    clearRecoveredWorkspaceDraft();
  } finally {
    unregister();
    vi.unstubAllGlobals();
  }
});

it('exits workspace-scoped entity routes before broadcasting motion:account-changed on workspace switch (OPEND-8451)', async () => {
  expect(workspaceSwitchExitHref('https://example.test/agent/853efcea-6506-5b00-ab03-bd55899763f9')).toBe('/agent');
  expect(workspaceSwitchExitHref('https://example.test/design/projects/proj-123')).toBe('/studios/design');
  expect(workspaceSwitchExitHref('https://example.test/studios/design/projects/proj-123')).toBe('/studios/design');
  expect(workspaceSwitchExitHref('https://example.test/editor/motion-proj-1?session=s1')).toBe('/studios/motion');
  expect(workspaceSwitchExitHref('https://example.test/assets/asset-9')).toBe('/assets');
  expect(workspaceSwitchExitHref('https://example.test/scenarios/ads/run-1')).toBe('/studios/ads');
  expect(workspaceSwitchExitHref('https://example.test/studios/tv/proj-1/canvas')).toBe('/studios/tv');
  expect(workspaceSwitchExitHref('https://example.test/explore')).toBeNull();
  expect(workspaceSwitchExitHref('https://example.test/agent')).toBeNull();
  expect(workspaceSwitchExitHref('https://example.test/design')).toBeNull();
  expect(workspaceSwitchExitHref('https://example.test/studios/design')).toBeNull();
  expect(workspaceSwitchExitHref('https://example.test/studios/motion')).toBeNull();
  expect(workspaceSwitchExitHref('https://example.test/settings/account')).toBeNull();

  // Merged-site prefix routes translate through studioPathname before entity matching.
  const { renderPublicBaseMeta, resetPublicBaseCache } = await import('../../../shared/public-base');
  document.head.insertAdjacentHTML(
    'beforeend',
    renderPublicBaseMeta({
      origin: 'https://example.test',
      pagePrefix: '/studio',
      apiPrefix: '/studio',
      authPrefix: '/studio',
      assetPrefix: '/studio',
    }),
  );
  resetPublicBaseCache();
  try {
    expect(workspaceSwitchExitHref('https://example.test/studio/design/projects/proj-123')).toBe('/studios/design');
    expect(workspaceSwitchExitHref('https://example.test/studio/tv/proj-1/canvas')).toBe('/studios/tv');
    expect(workspaceSwitchExitHref('https://example.test/studio/game/?game=g-1')).toBe('/studios/game');
    expect(workspaceSwitchExitHref('https://example.test/studio/design/')).toBeNull();
  } finally {
    document.head.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
  }

  const originalHref = window.location.href;
  window.history.replaceState(null, '', '/agent/chat-old-ws-1');
  let pathnameOnCacheInvalidation = '';
  let pathnameOnAccountChanged = '';
  const unsubscribeCache = subscribePrivateCacheInvalidation(() => {
    if (!pathnameOnCacheInvalidation) pathnameOnCacheInvalidation = window.location.pathname;
  });
  const onAccountChanged = () => {
    pathnameOnAccountChanged = window.location.pathname;
  };
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === '/api/account/workspaces/switch' || url === '/motion-api/account/workspaces/switch') {
      return new Response(
        JSON.stringify({
          ok: true,
          activeWorkspace: { id: 'ws-2', slug: 'personal', name: "Amy's workspace", role: 'owner', externalWorkspaceId: 'ext-ws-2' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === '/api/design/workspaces/select') {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('Not Found', { status: 404 });
  });
  window.addEventListener('motion:account-changed', onAccountChanged);
  try {
    accountHook.account = {
      state: 'signed-in',
      userId: 'u-1',
      authMode: 'oidc',
      plan: 'free',
      billingUnavailable: false,
      user: { name: 'Amy', email: 'amy@example.test' },
      activeWorkspace: { id: 'ws-1', slug: 'max', name: 'max', role: 'member', externalWorkspaceId: 'ext-ws-1' },
      workspaces: [
        { id: 'ws-1', slug: 'max', name: 'max', role: 'member', externalWorkspaceId: 'ext-ws-1' },
        { id: 'ws-2', slug: 'personal', name: "Amy's workspace", role: 'owner', externalWorkspaceId: 'ext-ws-2' },
      ],
    };
    mountHost(<I18nProvider initialLocale="zh-CN"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await settle();
    await click(document.querySelector('[aria-label="账户菜单"]') ?? document.querySelector('[aria-label="Account menu"]'));
    const wsTrigger = document.querySelector('[data-odui-icon="stack-line"]')!.closest<HTMLElement>('[role="menuitem"], button')!;
    await click(wsTrigger);
    const secondWs = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(el => el.textContent?.includes("Amy's workspace"))!;
    await click(secondWs);
    await vi.waitFor(() => expect(pathnameOnAccountChanged).toBe('/agent'));
    expect(pathnameOnCacheInvalidation).toBe('/agent');
    expect(window.location.pathname).toBe('/agent');
  } finally {
    unsubscribeCache();
    window.removeEventListener('motion:account-changed', onAccountChanged);
    fetchSpy.mockRestore();
    window.history.replaceState(null, '', originalHref);
  }
});

it('bypasses stale billing cache on window focus return after leaving the tab to refresh workspace directory (ODC-48)', async () => {
  accountHook.account = {
    state: 'signed-in',
    userId: 'u-1',
    authMode: 'oidc',
    plan: 'ultra_400',
    billingUnavailable: false,
    user: { name: 'Elian', email: 'elian@example.test' },
    activeWorkspace: { id: 'ws-1', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-1' },
    workspaces: [{ id: 'ws-1', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-1' }],
  };
  mountHost(<I18nProvider initialLocale="zh-CN"><ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" /></I18nProvider>);
  await settle();
  accountHook.refresh.mockClear();

  // Simulate user switching away to AMR Console tab and returning within the 10s cache window.
  await act(async () => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  expect(accountHook.refresh).toHaveBeenCalledWith(true, false);
});

it('consumes ?workspaceId handoff on signed-in Studio entry, switches active workspace, and cleans URL (OPEND-8687)', async () => {
  expect(readWorkspaceHandoffTarget('https://open-design.ai/studio?workspaceId=ws-team-1&foo=bar#top')).toEqual({
    requestedWorkspaceId: 'ws-team-1',
    cleanHref: '/studio?foo=bar#top',
  });
  expect(readWorkspaceHandoffTarget('https://open-design.ai/studio?workspaceId=ws-team-1')).toEqual({
    requestedWorkspaceId: 'ws-team-1',
    cleanHref: '/studio',
  });
  expect(readWorkspaceHandoffTarget('https://open-design.ai/studio/design/projects/p1?workspaceId=ws-team-1')).toBeNull();
  expect(readWorkspaceHandoffTarget('https://open-design.ai/oauth/authorize?workspaceId=ws-team-1')).toBeNull();
  expect(readWorkspaceHandoffTarget('https://open-design.ai/opentv-app/projects/1?workspaceId=ws-team-1')).toBeNull();
  expect(readWorkspaceHandoffTarget('https://open-design.ai/studio?workspaceId=ws-team-1&embed=1')).toBeNull();

  const originalHref = window.location.href;
  window.history.replaceState(null, '', '/?workspaceId=ext-ws-team&utm=invite');
  const switchCalls: Array<{ path: string; body: unknown }> = [];
  let cacheInvalidations = 0;
  const unsubscribeCache = subscribePrivateCacheInvalidation(() => {
    cacheInvalidations += 1;
  });
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/account/workspaces/switch')) {
      switchCalls.push({ path: url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(
        JSON.stringify({
          ok: true,
          activeWorkspace: {
            id: 'ws-team-local',
            slug: 'design-team',
            name: 'Design Team',
            role: 'member',
            externalWorkspaceId: 'ext-ws-team',
            workspaceType: 'team',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('Not Found', { status: 404 });
  });
  try {
    accountHook.account = {
      state: 'signed-in',
      userId: 'u-1',
      authMode: 'oidc',
      plan: 'free',
      billingUnavailable: false,
      user: { name: 'Amy', email: 'amy@example.test' },
      activeWorkspace: { id: 'ws-personal', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-personal' },
      workspaces: [{ id: 'ws-personal', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-personal' }],
    };
    accountHook.refresh.mockClear();
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await vi.waitFor(() => expect(cacheInvalidations).toBeGreaterThan(0));
    expect(switchCalls).toHaveLength(1);
    expect(switchCalls[0]?.path.endsWith('/account/workspaces/switch')).toBe(true);
    expect(switchCalls[0]?.body).toEqual({
      workspaceId: 'ext-ws-team',
      expectedWorkspaceId: 'ws-personal',
    });
    expect(window.location.search).toBe('?utm=invite');
    expect(accountHook.refresh).toHaveBeenCalledWith(true, true);
  } finally {
    unsubscribeCache();
    fetchSpy.mockRestore();
    window.history.replaceState(null, '', originalHref);
  }
});

it('cleans ?workspaceId without switching when already active and fails open on 403 (OPEND-8687)', async () => {
  const originalHref = window.location.href;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ code: 'WORKSPACE_FORBIDDEN' }), { status: 403 }));
  let cacheInvalidations = 0;
  const unsubscribeCache = subscribePrivateCacheInvalidation(() => {
    cacheInvalidations += 1;
  });
  try {
    // Already active -> zero fetch calls, URL cleaned
    window.history.replaceState(null, '', '/?workspaceId=ext-ws-personal');
    accountHook.account = {
      state: 'signed-in',
      userId: 'u-1',
      authMode: 'oidc',
      plan: 'free',
      billingUnavailable: false,
      user: { name: 'Amy', email: 'amy@example.test' },
      activeWorkspace: { id: 'ws-personal', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-personal' },
      workspaces: [{ id: 'ws-personal', slug: 'personal', name: 'Personal workspace', role: 'owner', externalWorkspaceId: 'ext-ws-personal' }],
    };
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await settle();
    expect(window.location.search).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Unauthorized workspace -> 403 fail-open, URL cleaned, no workspace cache invalidation
    cleanupMounted();
    cacheInvalidations = 0;
    window.history.replaceState(null, '', '/?workspaceId=ext-ws-forbidden');
    mountHost(<I18nProvider initialLocale="en"><ApplicationAccountMenu settings={null} openSettings={() => {}} /></I18nProvider>);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    await settle();
    expect(window.location.search).toBe('');
    expect(cacheInvalidations).toBe(0);
  } finally {
    unsubscribeCache();
    fetchSpy.mockRestore();
    window.history.replaceState(null, '', originalHref);
  }
});

it('hides account menu upgrade and year-end promo entries for team non-owners (OPEND-9135)', async () => {
  accountHook.account = {
    state: 'signed-in',
    userId: 'u-1',
    authMode: 'oidc',
    plan: 'free',
    billingUnavailable: false,
    user: { name: 'Member', email: 'member@example.test' },
    activeWorkspace: {
      id: 'ws-team',
      slug: 'team-plus',
      name: 'Team plus',
      role: 'editor',
      externalWorkspaceId: 'ext-team',
      workspaceType: 'team',
    },
    workspaces: [
      { id: 'ws-team', slug: 'team-plus', name: 'Team plus', role: 'editor', externalWorkspaceId: 'ext-team', workspaceType: 'team' },
    ],
  };
  mountHost(
    <I18nProvider initialLocale="en">
      <ApplicationAccountMenu settings={null} openSettings={() => {}} trackingPage="explore" />
    </I18nProvider>,
  );
  await settle();
  await click(document.querySelector('[aria-label="Account menu"]'));
  expect(document.querySelector('.om-account-upgrade')).toBeNull();
  expect(document.body.textContent).not.toContain('Year-End');
  expect(document.body.textContent).not.toContain('60%');
});
