// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { makeSnapshot } from './personalAgentFixtures';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest, syncHostedAccountAfterSignIn } from './AccountSettings';
import { subscribeEntitlementModal, type EntitlementModalRequest } from './entitlementModalBus';
import { consumeAuthCancelledFromUrl } from './authRecoveryStore';
import { PersonalAgentPanel, preloadPersonalAgentDrawer } from './PersonalAgentPanel';
import { clearPrivateSwrCache, dispatchPrivateAccountChanged } from './swrCache';
import { resetTrackingV2ForTests } from './trackingV2';
import { setNativeValue, jsonResponse, flushMicrotasks } from './personalAgent.test-utils';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadPersonalAgentDrawer());

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  document.head
    .querySelectorAll('meta[name="openmotion-runtime"], meta[name="openmotion-auth"]')
    .forEach((el) => el.remove());
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  resetAccountSummaryCacheForTest();
  clearPrivateSwrCache();
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
});

describe('Odi guest sign-in recovery', () => {
  it.each(['memory', 'schedules'] as const)('resumes the requested guest %s action after redirect', async tab => {
    document.head.append(
      Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }),
      Object.assign(document.createElement('meta'), { name: 'openmotion-auth', content: 'guest' }),
    );
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    const writes: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(apiUrl('account/summary'))) return jsonResponse({
        authenticated: true, authMode: 'oidc',
        user: { id: 'user_1', email: 'odi@example.test', displayName: 'Odi User' },
        activeWorkspace: { id: 'ws_1', slug: 'ws-1', name: 'Workspace', role: 'owner' },
      });
      if (url.includes(apiUrl('personal-agent')) && init?.method !== 'GET') {
        writes.push({ method: init?.method, data: JSON.parse(String(init?.body)) });
      }
      return jsonResponse(makeSnapshot());
    }));
    const mount = async () => {
      await act(async () => root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>));
      await flushMicrotasks();
    };
    const click = async (selector: string) => act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
    const loginButton = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text && !b.closest('.om-pa-drawer'))!;
    try {
      await mount();
      await click('[aria-label="Toggle sidebar"]');
      const tabs = container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab');
      expect(tabs).toHaveLength(5);
      for (const index of [0, 1]) {
        await act(async () => tabs[index]!.click());
        expect(container.querySelector('.om-pa-drawer-empty')?.textContent).toContain(index === 0 ? 'pick up where you left off' : 'download the files Odi created');
      }
      const memory = tab === 'memory';
      await act(async () => tabs[memory ? 2 : 3]!.click());
      expect(container.querySelector('.om-pa-drawer-empty')?.textContent).toContain(memory ? 'remember your preferences' : 'manage your follow-ups');
      expect(container.querySelector('.om-pa-drawer-empty button')?.textContent).toBe('Sign in');
      if (memory) {
        expect(container.querySelector('.om-pa-drawer-card, .om-pa-memory-form, .om-pa-archive-disclosure')).toBeNull();
        expect(container.querySelectorAll('.om-pa-drawer-body button')).toHaveLength(1);
      } else {
        expect(container.querySelector('.om-pa-cloud-notice')).not.toBeNull();
        expect(container.querySelector('.om-pa-view-head, .om-pa-filter-pills, .om-pa-sched-sheet, .om-pa-sched-list')).toBeNull();
      }
      await click('.om-pa-drawer-empty button');
      await act(async () => loginButton('Sign in').click());
      expect(writes).toEqual([]);
      requests[0]!.onBeforeAuthRedirect?.();
      await act(async () => root.render(null));
      await act(async () => { await syncHostedAccountAfterSignIn(); dispatchPrivateAccountChanged(false); });
      await mount();
      await act(async () => { dispatchPrivateAccountChanged(false); });
      await flushMicrotasks();
      expect(writes).toEqual([]);
      if (memory) {
        await click('.om-pa-drawer-card .om-pa-drawer-subhead button');
        expect(container.querySelector('.om-pa-memory-form')).not.toBeNull();
      } else {
        expect(container.querySelector('.om-pa-banner-cta')).not.toBeNull();
        expect(container.querySelector('.om-pa-filter-pills')).not.toBeNull();
      }
      expect(container.querySelector('.om-pa-drawer-tab[aria-selected="true"]')?.textContent).toBe(memory ? 'Memory' : 'Follow up');
    } finally {
      unsubscribe();
    }
  });

  it.each(['send', 'cancel', 'slack', 'edit', 'redirect', 'redirectCancel', 'settingsRedirectCancel', 'slackRedirectCancel', 'back', 'dismiss', 'settings', 'settingsRedirect', 'settingsCancel', 'settingsRetry'] as const)('resumes only the requested guest action after sign-in (%s)', async action => {
    document.head.append(
      Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }),
      Object.assign(document.createElement('meta'), { name: 'openmotion-auth', content: 'guest' }),
    );
    const snapshot = makeSnapshot();
    const cancelledReturn = action.endsWith('RedirectCancel') || action === 'redirectCancel';
    const originalUrl = location.href;
    if (cancelledReturn) history.replaceState(null, '', '/odi?b=2&a=1');
    const settings = action.startsWith('settings');
    const slack = action.startsWith('slack');
    const patches: unknown[] = [];
    const posts: string[] = [];
    const connect = vi.fn();
    const requests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => requests.push(request));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(apiUrl('account/summary'))) return jsonResponse({
        authenticated: true, authMode: 'oidc',
        user: { id: 'user_1', email: 'odi@example.test', displayName: 'Odi User' },
        activeWorkspace: { id: 'ws_1', slug: 'ws-1', name: 'Workspace', role: 'owner' },
      });
      if (url.includes(apiUrl('personal-agent/profile'))) {
        const patch = JSON.parse(String(init?.body));
        patches.push(patch);
        if (action === 'settingsRetry' && patches.length === 1) return jsonResponse({ error: 'Failed' }, 400);
        return jsonResponse({ ...snapshot, profile: { ...snapshot.profile, ...patch } });
      }
      if (url.includes(apiUrl('personal-agent/turns'))) {
        posts.push(JSON.parse(String(init?.body)).text);
        return jsonResponse({ state: snapshot });
      }
      return jsonResponse(snapshot);
    }));
    try {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} onConnectPlatform={connect} /></I18nProvider>);
      });
      const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
      await act(async () => { editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); });
      const draft = editor.value;
      expect(draft).toBeTruthy();
      expect(requests).toHaveLength(0);
      if (settings) {
        await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Toggle sidebar"]')!.click());
        expect(container.querySelectorAll('[role="tab"]')).toHaveLength(5);
        await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Edit persona"]')!.click());
        await act(async () => {
          setNativeValue(container.querySelector<HTMLInputElement>('[aria-label="Edit assistant name"]')!, 'Nova');
          setNativeValue(container.querySelector<HTMLTextAreaElement>('[aria-label="Persona"]')!, 'Be concise');
        });
        expect(requests).toHaveLength(0);
        await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-save-btn')!.click());
        expect(patches).toEqual([]);
      } else await act(async () => {
        if (slack) {
          Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-im-platform-btn')).find(btn => btn.textContent?.includes('Slack'))!.click();
        } else editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(requests).toHaveLength(0);
      const dialog = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog')).find(el => el.textContent?.includes('Sign in'))!;
      expect(dialog.textContent).toContain(settings ? 'Sign in to save' : slack ? 'Sign in to OpenDesign' : 'Sign in to send');
      expect(document.activeElement).toBe(dialog.querySelector('[tabindex="-1"].om-pa-login-title'));
      const button = (label: string) => Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === label)!;
      if (action === 'dismiss' || action === 'settingsCancel') {
        await act(async () => button('Cancel').click());
        if (settings) {
          expect(container.querySelector<HTMLInputElement>('[aria-label="Edit assistant name"]')?.value).toBe('Nova');
          expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Persona"]')?.value).toBe('Be concise');
        }
        expect(editor.value).toBe(draft);
        expect(requests).toHaveLength(0);
        expect(posts).toEqual([]);
        return;
      }
      await act(async () => button('Sign in').click());
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ mode: 'guest' });
      expect(posts).toEqual([]);
      expect(connect).not.toHaveBeenCalled();
      if (action === 'cancel') requests[0]!.onAuthCancel?.();
      if (action === 'edit') await act(async () => { setNativeValue(editor, 'New draft'); });
      expect(editor.value).toBe(action === 'edit' ? 'New draft' : draft);
      const remount = async () => {
        await act(async () => {
          root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} onConnectPlatform={connect} /></I18nProvider>);
        });
        await flushMicrotasks();
      };
      if (cancelledReturn || action === 'redirect' || action === 'settingsRedirect' || action === 'back') {
        requests[0]!.onBeforeAuthRedirect?.();
        await act(async () => { root.render(null); });
        if (cancelledReturn) {
          history.replaceState(null, '', '/odi?a=1&auth_cancelled=1&b=2');
          if (settings || slack) expect(consumeAuthCancelledFromUrl()).toBe(true);
        }
        if (action === 'back') {
          await remount();
          expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(draft);
        }
      }
      await act(async () => { await syncHostedAccountAfterSignIn(); dispatchPrivateAccountChanged(false); });
      if (cancelledReturn || action === 'redirect' || action === 'settingsRedirect') await remount();
      await flushMicrotasks();
      await act(async () => { dispatchPrivateAccountChanged(false); });
      await flushMicrotasks();
      if (settings && cancelledReturn) {
        expect(patches).toEqual([]);
        expect(container.querySelector<HTMLInputElement>('[aria-label="Edit assistant name"]')?.value).toBe('Nova');
        expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Persona"]')?.value).toBe('Be concise');
      } else if (settings) {
        const patch = { name: 'Nova', persona: 'Be concise', locale: 'en' };
        expect(patches).toEqual([patch]);
        if (action === 'settingsRetry') {
          expect(container.querySelector<HTMLInputElement>('[aria-label="Edit assistant name"]')?.value).toBe('Nova');
          await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-save-btn')!.click());
          expect(patches).toEqual([patch, patch]);
        }
        expect(container.querySelector('.om-pa-persona-prose')?.textContent).toBe('Be concise');
      }
      const shouldSend = action === 'send' || action === 'redirect';
      expect(posts).toEqual(shouldSend ? [draft] : []);
      expect(container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')?.value).toBe(shouldSend ? '' : action === 'edit' ? 'New draft' : draft);
      expect(connect).toHaveBeenCalledTimes(slack && !cancelledReturn ? 1 : 0);
      if (slack && !cancelledReturn) expect(connect).toHaveBeenCalledWith('slack');
    } finally {
      history.replaceState(null, '', originalUrl);
      unsubscribe();
    }
  });
});
