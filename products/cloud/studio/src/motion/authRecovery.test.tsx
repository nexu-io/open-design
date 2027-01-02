// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import {
  AUTH_PENDING_DRAFT_KEY,
  PENDING_DRAFT_TTL_MS,
  AuthRecoveryNotice,
  HOME_DRAFT_STORAGE_KEY,
  classifyAuthHttpError,
  clearAuthPendingDraft,
  consumeAuthCancelledFromUrl,
  markAuthenticatedSession,
  notifyAuthRecovery,
  readAuthPendingDraft,
  readPersistedStudioDrafts,
  saveAuthPendingDraft,
  savePersistedStudioDraft,
} from './authRecovery';
import {
  ODI_LOGIN_INTENT_KEY,
  retireUnclaimedStudioIntent,
  armGuestStudioAutoSubmit,
  clearAuthReturnExpectation,
  clearGuestStudioAutoSubmit,
  clearPersistedStudioDraft,
  hasPendingGuestStudioAutoSubmit,
  matchesAuthReturnPath,
  readAuthReturnExpectation,
  recordAuthReturnExpectation,
} from './authRecoveryStore';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { normalizeRoutePathForTelemetry, sendAuthReturnStabilitySignal } from './authReturnMonitoring';
import { resetMotionTrackingForTests, setMotionTrackingEnabled } from './tracking';
import { startPublishSignIn } from '../gameHostBoundary/account';
import * as tracertClient from './tracertClient';
import { dispatchPrivateAccountChanged, getPrivateStorageEpoch, setPrivateSwrIdentity } from './swrCache';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { WORKSPACE_LOCATION_CHANGED } from '../utils/workspaceHistory';
import { assetRequest } from './assetClient';
import { AssetBrowserContent, useAssetBrowser } from './AssetBrowser';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('authRecovery (A01 / A03)', () => {
  it.each(['open_editor', 'use_template'] as const)('offers %s once and rejects a late click after switching accounts', async action => {
    const draft = {
      action, templateId: action === 'use_template' ? 'custom-agents' : undefined,
      returnTo: '/', idempotencyKey: 'original-click', savedAt: Date.now(),
    };
    history.replaceState(null, '', '/');
    setPrivateSwrIdentity({ userId: 'first' });
    const opening = { draft, epoch: getPrivateStorageEpoch() };
    const dismiss = vi.fn();
    const creation = Promise.withResolvers<boolean>();
    const resume = vi.fn(() => creation.promise);
    try {
      await act(async () => root.render(
        <I18nProvider initialLocale="en">
          <AuthRecoveryNotice opening={opening} onDismissOpening={dismiss} onResumePendingDraft={resume} />
        </I18nProvider>,
      ));
      const button = host.querySelector<HTMLButtonElement>('[data-kind="pending_draft"] button')!;
      expect(button.textContent).toContain('Continue');
      expect(resume).not.toHaveBeenCalled();
      await act(async () => { button.click(); button.click(); });
      expect(resume).toHaveBeenCalledExactlyOnceWith(draft);
      await act(async () => creation.resolve(true));
      expect(dismiss).toHaveBeenCalledOnce();
      // A stale DOM click must be safe even before the account change has re-rendered the notice.
      setPrivateSwrIdentity({ userId: 'second' });
      await act(async () => button.click());
      expect(resume).toHaveBeenCalledOnce();
      expect(dismiss).toHaveBeenCalledTimes(2);
      expect(readAuthPendingDraft()).toBeNull();
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  describe.each(['open_editor', 'use_template'] as const)('manual %s deadline', action => {
    it.each(['before expiry', 'timer fires', 'late click'])('%s', async scenario => {
      vi.useFakeTimers();
      const start = Date.now();
      const resume = vi.fn(() => true);
      const opening = { epoch: getPrivateStorageEpoch(), draft: {
        action, templateId: action === 'use_template' ? 'custom-agents' : undefined,
        returnTo: '/', savedAt: start, idempotencyKey: 'opening',
      } };
      function Notice() {
        const [visible, setVisible] = useState(true);
        return <AuthRecoveryNotice opening={visible ? opening : null} onDismissOpening={() => setVisible(false)}
          onResumePendingDraft={resume} />;
      }
      try {
        history.replaceState(null, '', '/');
        await act(async () => root.render(<I18nProvider initialLocale="en"><Notice /></I18nProvider>));
        await act(async () => vi.advanceTimersByTimeAsync(PENDING_DRAFT_TTL_MS - 1));
        const button = host.querySelector<HTMLButtonElement>('[data-kind="pending_draft"] button')!;
        expect(button.textContent).toContain('Continue');
        if (scenario === 'timer fires') {
          await act(async () => vi.advanceTimersByTimeAsync(1));
        } else {
          // A background tab can receive a click before its overdue timer runs.
          if (scenario === 'late click') vi.setSystemTime(start + PENDING_DRAFT_TTL_MS);
          await act(async () => button.click());
        }
        expect(resume).toHaveBeenCalledTimes(scenario === 'before expiry' ? 1 : 0);
        expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it.each(['before expiry', 'timer fires', 'late click'])('respects the stored draft deadline (%s)', async scenario => {
    vi.useFakeTimers();
    try {
      const draft = saveAuthPendingDraft({ action: 'create_project', instruction: 'Saved project' });
      const resume = vi.fn(() => true);
      vi.setSystemTime(draft.savedAt + PENDING_DRAFT_TTL_MS - 1);
      await act(async () => root.render(
        <I18nProvider initialLocale="en"><AuthRecoveryNotice onResumePendingDraft={resume} /></I18nProvider>,
      ));
      const button = host.querySelector<HTMLButtonElement>('[data-kind="pending_draft"] button')!;
      expect(button.textContent).toContain('Continue');
      if (scenario === 'timer fires') {
        await act(async () => vi.advanceTimersByTimeAsync(1));
      } else {
        if (scenario === 'late click') vi.setSystemTime(draft.savedAt + PENDING_DRAFT_TTL_MS + 1);
        await act(async () => { button.click(); button.click(); });
      }
      if (scenario === 'before expiry') expect(resume).toHaveBeenCalledExactlyOnceWith(draft);
      else expect(resume).not.toHaveBeenCalled();
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      expect(safeSessionStorage()!.getItem(AUTH_PENDING_DRAFT_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['Continue', 'Dismiss'])('hides a stale notice on %s without deleting a newer draft', async action => {
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'w' });
    try {
      const draft = saveAuthPendingDraft({ action: 'create_project' }, 'first:w');
      const resume = vi.fn(() => true);
      await act(async () => root.render(
        <I18nProvider initialLocale="en"><AuthRecoveryNotice onResumePendingDraft={resume} /></I18nProvider>,
      ));
      const button = [...host.querySelectorAll('button')].find(b => b.textContent === action)!;
      const replacement = JSON.stringify({ ...draft, idempotencyKey: 'new', recoveryOwner: 'first:w' });
      safeSessionStorage()!.setItem(AUTH_PENDING_DRAFT_KEY, replacement);
      await act(async () => button.click());
      expect(resume).not.toHaveBeenCalled();
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      expect(safeSessionStorage()!.getItem(AUTH_PENDING_DRAFT_KEY)).toBe(replacement);
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it('classifies 401 auth_required and 503 auth_unavailable distinctly', () => {
    expect(classifyAuthHttpError(401, { code: 'UNAUTHORIZED', errorCode: 'auth_required' })?.kind).toBe('auth_required');
    expect(classifyAuthHttpError(503, { code: 'AUTH_UNAVAILABLE', errorCode: 'auth_unavailable' })?.kind).toBe('auth_unavailable');
    expect(classifyAuthHttpError(500, { code: 'INTERNAL_ERROR' })).toBeNull();
  });

  it('preserves draft & idempotency key on 401 auth_required, keeps draft on cancel, and navigates to /auth/login on sign in', async () => {
    window.localStorage.setItem(HOME_DRAFT_STORAGE_KEY, 'My unsaved prompt');
    const onLoginNavigate = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AuthRecoveryNotice onLoginNavigate={onLoginNavigate} />
        </I18nProvider>,
      );
    });

    const savedDraft = saveAuthPendingDraft({
      action: 'use_template',
      templateId: 'tpl-hero',
      instruction: 'Launch trailer',
      returnTo: '/?templates=1&template=tpl-hero',
    });

    await act(async () => {
      notifyAuthRecovery({
        kind: 'auth_required',
        status: 401,
        message: 'Session expired',
        returnTo: savedDraft.returnTo,
        draft: savedDraft,
      });
    });

    const banner = host.querySelector('[data-kind="auth_required"]');
    expect(banner?.textContent).toContain('Your session has expired');

    // Clicking Sign in again navigates to /auth/login?returnTo=...&device_id=... while keeping draft preserved.
    const signInBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Sign in again'))!;
    await act(async () => signInBtn.click());
    expect(onLoginNavigate).toHaveBeenCalledTimes(1);
    const loginNavUrl = new URL(String(onLoginNavigate.mock.calls[0]?.[0] ?? ''), 'https://cloud.example.test');
    expect(loginNavUrl.pathname).toBe('/auth/login');
    expect(loginNavUrl.searchParams.get('hook_id')).toBe('other_hook');
    expect(loginNavUrl.searchParams.get('entry_id')).toBeTruthy();
    expect(loginNavUrl.searchParams.get('returnTo')).toBe('/?templates=1&template=tpl-hero');
    expect(loginNavUrl.searchParams.get('device_id')).toBeTruthy();
    expect(window.localStorage.getItem(HOME_DRAFT_STORAGE_KEY)).toBe('My unsaved prompt');
    expect(readAuthPendingDraft()?.idempotencyKey).toBe(savedDraft.idempotencyKey);

    // Clicking Cancel dismisses the prompt without deleting drafts.
    const cancelBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!;
    await act(async () => cancelBtn.click());
    expect(host.querySelector('[data-kind="auth_required"]')).toBeNull();
    expect(window.localStorage.getItem(HOME_DRAFT_STORAGE_KEY)).toBe('My unsaved prompt');
    expect(readAuthPendingDraft()?.templateId).toBe('tpl-hero');
  });

  it('keeps the expired request private through Sign in again and offers the same request after verification', async () => {
    history.replaceState(null, '', '/');
    setPrivateSwrIdentity(null);
    const login = vi.fn(), resume = vi.fn(() => true);
    try {
      await act(async () => root.render(<I18nProvider initialLocale="en">
        <AuthRecoveryNotice onLoginNavigate={login} onResumePendingDraft={resume} />
      </I18nProvider>));
      await act(async () => {
        saveAuthPendingDraft({ action: 'start_session', instruction: 'Unsent brief', idempotencyKey: 'expired' }, 'first:known');
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: 'Session expired', sessionExpired: true, hasDraft: true });
      });
      // WorkspaceFrame remounts this notice when the 401 retires the signed-in editor.
      await act(async () => root.render(<I18nProvider initialLocale="en">
        <AuthRecoveryNotice key="after-expiry" onLoginNavigate={login} onResumePendingDraft={resume} />
      </I18nProvider>));
      expect(host.textContent).toContain('Sign in again');
      await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="auth_required"] button')!.click());
      expect(login).toHaveBeenCalledOnce();
      expect(readAuthPendingDraft()).toBeNull();
      await act(async () => {
        setPrivateSwrIdentity({ userId: 'first', workspaceId: 'known' });
        dispatchPrivateAccountChanged(false);
      });
      expect(resume).not.toHaveBeenCalled();
      await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="pending_draft"] button')!.click());
      expect(resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ instruction: 'Unsent brief', idempotencyKey: 'expired' }));
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it.each(['guest', 'interrupted', 'same owner', 'redirect'])('offers manual recovery only after a verified login (%s)', async scenario => {
    history.replaceState(null, '', '/');
    setPrivateSwrIdentity(null);
    const login = vi.fn(), resume = vi.fn(() => true);
    const notice = (signedIn: boolean) => <I18nProvider initialLocale="en">
      <AuthRecoveryNotice signedIn={signedIn} onLoginNavigate={login} onResumePendingDraft={resume} />
    </I18nProvider>;
    const draft = { action: 'start_session', instruction: 'guest-text', idempotencyKey: 'guest-request' } as const;
    try {
      await act(async () => root.render(notice(false)));
      await act(async () => {
        saveAuthPendingDraft(draft, scenario === 'same owner' ? 'first:w' : null);
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: 'Sign in', hasDraft: true });
      });
      if (scenario === 'redirect' || scenario === 'interrupted') {
        await act(async () => host.querySelector<HTMLButtonElement>('[data-kind="auth_required"] button')!.click());
        expect(login).toHaveBeenCalledOnce();
      }
      if (scenario === 'redirect') {
        await act(async () => root.render(null));
        await act(async () => root.render(notice(false)));
      } else {
        safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'first:w');
        await act(async () => { simulateBrowserEvent(window, new StorageEvent('storage', {
          key: PRIVATE_SCOPE_STORAGE_KEY, newValue: 'first:w', storageArea: safeLocalStorage(),
        })); });
      }
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      await act(async () => {
        setPrivateSwrIdentity({ userId: 'first', workspaceId: 'w' });
        root.render(notice(true));
      });
      expect(resume).not.toHaveBeenCalled();
      const button = host.querySelector<HTMLButtonElement>('[data-kind="pending_draft"] button');
      if (scenario === 'guest' || scenario === 'interrupted') {
        expect(button).toBeNull();
        expect(safeSessionStorage()!.getItem(AUTH_PENDING_DRAFT_KEY)).toBeNull();
      } else {
        expect(button?.textContent).toContain('Continue');
        await act(async () => button!.click());
        expect(resume).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(draft));
      }
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it('shows non-destructive retry banner on 503 auth_unavailable without prompting re-login', async () => {
    const onRetry = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AuthRecoveryNotice onRetry={onRetry} />
        </I18nProvider>,
      );
    });

    await act(async () => {
      notifyAuthRecovery({
        kind: 'auth_unavailable',
        status: 503,
        message: 'AMR unreachable',
      });
    });

    const banner = host.querySelector('[data-kind="auth_unavailable"]');
    expect(banner?.textContent).toContain('Temporarily unable to verify your login status');
    expect(banner?.textContent).not.toContain('Sign in again');

    const retryBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retryBtn.click());
    expect(onRetry).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-kind="auth_unavailable"]')).toBeNull();
  });

  it('restores saved draft after login and resumes once with the exact preserved idempotencyKey', async () => {
    const draft = saveAuthPendingDraft({
      action: 'use_template',
      templateId: 'tpl-123',
      instruction: 'Promo video',
      homeDraftSnapshot: 'Promo video',
    });
    // Simulate localStorage cleared during redirect — restoreHomeDraftIfMissing must recover it.
    window.localStorage.removeItem(HOME_DRAFT_STORAGE_KEY);

    const onResume = vi.fn(async () => true);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <AuthRecoveryNotice onResumePendingDraft={onResume} />
        </I18nProvider>,
      );
    });

    expect(window.localStorage.getItem(HOME_DRAFT_STORAGE_KEY)).toBe('Promo video');
    const continueBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Continue')!;
    await act(async () => continueBtn.click());

    expect(onResume).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: draft.idempotencyKey,
      templateId: 'tpl-123',
      instruction: 'Promo video',
    }));
    expect(window.sessionStorage.getItem(AUTH_PENDING_DRAFT_KEY)).toBeNull();
    clearAuthPendingDraft();
  });

  it('only shows a manual Continue prompt on the saved return route', async () => {
    const original = location.pathname + location.search + location.hash;
    saveAuthPendingDraft({ action: 'create_project', returnTo: '/motion' });
    const onResume = vi.fn(async () => true);
    try {
      history.replaceState(null, '', '/explore');
      await act(async () => root.render(
        <I18nProvider initialLocale="en"><AuthRecoveryNotice onResumePendingDraft={onResume} /></I18nProvider>,
      ));
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      await act(async () => {
        history.replaceState(null, '', '/motion');
        window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
      });
      expect(host.querySelector('[data-kind="pending_draft"]')).not.toBeNull();
      await act(async () => {
        history.replaceState(null, '', '/explore');
        window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
      });
      expect(host.querySelector('[data-kind="pending_draft"]')).toBeNull();
      expect(onResume).not.toHaveBeenCalled();
    } finally {
      history.replaceState(null, '', original);
    }
  });

  it('localizes zh-CN recovery banners, distinguishes guest vs expired session, and only mentions drafts when present (OPEND-5650)', async () => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <AuthRecoveryNotice />
        </I18nProvider>,
      );
    });

    // 1. Fresh guest without any draft -> localized guest sign-in prompt (no English, no expired session, no draft claim).
    await act(async () => {
      notifyAuthRecovery({
        kind: 'auth_required',
        status: 401,
        message: 'Authentication required',
        sessionExpired: false,
      });
    });
    let banner = host.querySelector('[data-kind="auth_required"]')!;
    expect(banner.getAttribute('data-auth-state')).toBe('guest');
    expect(banner.textContent).toContain('请先使用 OpenDesign 登录以继续。');
    expect(banner.textContent).not.toContain('Your session has expired');
    expect(banner.textContent).not.toContain('草稿');
    expect(banner.textContent).toContain('使用 OpenDesign 登录');

    // 2. Fresh guest WITH a preserved studio draft -> mentions preserved input in Chinese.
    savePersistedStudioDraft('design/text-to-image', { modality: 'image', prompt: 'sunset neon skyline', references: [] });
    await act(async () => {
      notifyAuthRecovery({
        kind: 'auth_required',
        status: 401,
        message: 'Authentication required',
        sessionExpired: false,
      });
    });
    banner = host.querySelector('[data-kind="auth_required"]')!;
    expect(banner.textContent).toContain('请先使用 OpenDesign 登录以继续，你输入的内容已保留。');

    // 3. Real session expiration WITHOUT draft -> localized expired prompt without claiming a draft exists.
    window.sessionStorage.clear();
    markAuthenticatedSession(true);
    const classifiedExpired = classifyAuthHttpError(401, {
      code: 'UNAUTHORIZED',
      errorCode: 'auth_required',
      sessionExpired: true,
      error: 'Session expired or revoked',
    });
    expect(classifiedExpired?.sessionExpired).toBe(true);
    await act(async () => {
      notifyAuthRecovery(classifiedExpired!);
    });
    banner = host.querySelector('[data-kind="auth_required"]')!;
    expect(banner.getAttribute('data-auth-state')).toBe('expired');
    expect(banner.textContent).toContain('登录状态已过期，请重新登录后继续。');
    expect(banner.textContent).not.toContain('草稿');
    expect(banner.textContent).toContain('重新登录');

    // 4. Navigating to another workspace page clears the banner so it never leaks onto Templates.
    await act(async () => {
      window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
    });
    expect(host.querySelector('[data-kind="auth_required"]')).toBeNull();
  });

  it('keeps the Odi draft and cancellation flag when session storage is full', () => {
    window.history.replaceState(null, '', '/odi?auth_cancelled=1');
    const raw = JSON.stringify({ draft: 'Keep this', action: 'send', returnTo: '/odi', expires: Date.now() + 60000 });
    sessionStorage.setItem(ODI_LOGIN_INTENT_KEY, raw);
    const write = vi.spyOn(sessionStorage, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });
    try {
      expect(consumeAuthCancelledFromUrl()).toBe(true);
      expect(window.location.search).toBe('?auth_cancelled=1');
      expect(sessionStorage.getItem(ODI_LOGIN_INTENT_KEY)).toBe(raw);
    } finally {
      write.mockRestore();
      sessionStorage.removeItem(ODI_LOGIN_INTENT_KEY);
    }
  });

  it('strips auth_cancelled=1, keeps studio drafts intact, and suppresses autoResume on cancel (OPEND-5647)', () => {
    window.history.replaceState(null, '', '/create/image?tab=draft&auth_cancelled=1');
    savePersistedStudioDraft('design/text-to-image', { modality: 'image', prompt: 'cyberpunk portrait', references: [] });
    saveAuthPendingDraft({
      action: 'use_template',
      templateId: 'custom-agents',
      returnTo: '/explore?template=custom-agents',
      autoResume: true,
    });

    expect(consumeAuthCancelledFromUrl()).toBe(true);
    expect(window.location.search).toBe('?tab=draft');
    expect(readAuthPendingDraft()).toBeNull();
    expect(readPersistedStudioDrafts<{ prompt: string }>()['design/text-to-image']?.prompt).toBe('cyberpunk portrait');
  });

  it('renders localized Chinese guest sign-in guide in AssetBrowser on 401 without firing global auth recovery banner (OPEND-5650)', async () => {
    const recoveryEvents: Event[] = [];
    const listener = (event: Event) => recoveryEvents.push(event);
    window.addEventListener('motion:auth-recovery', listener);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ code: 'UNAUTHORIZED', errorCode: 'auth_required', sessionExpired: false, error: 'Authentication required' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    function Harness() {
      const browser = useAssetBrowser({ kind: 'all', active: true });
      return <AssetBrowserContent browser={browser} onOpen={() => {}} />;
    }

    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <Harness />
          </I18nProvider>,
        );
      });
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      const guide = host.querySelector('.om-assets-guest-empty');
      expect(guide).not.toBeNull();
      expect(guide?.textContent).toContain('登录后查看个人资产库');
      expect(guide?.textContent).toContain('使用 OpenDesign 登录');
      expect(host.textContent).not.toContain('无法加载资产');
      expect(recoveryEvents).toHaveLength(0);

      // Direct read-only jobs call also suppresses the global recovery banner.
      await expect(assetRequest({ action: 'jobs' })).rejects.toThrow();
      expect(recoveryEvents).toHaveLength(0);
    } finally {
      window.removeEventListener('motion:auth-recovery', listener);
    }
  });

  it.each(['model change', 'catalog miss'])('keeps the draft without authorization after a %s', reason => {
    const key = 'cinema/text-to-video';
    savePersistedStudioDraft(key, { modality: 'video', prompt: 'original', model: 'video-a', references: [] });
    armGuestStudioAutoSubmit(key);
    expect(hasPendingGuestStudioAutoSubmit(key, Date.now(), 'video-a')).toBe(true);
    if (reason === 'catalog miss') retireUnclaimedStudioIntent();
    else expect(hasPendingGuestStudioAutoSubmit(key, Date.now(), 'video-b')).toBe(false);
    expect(hasPendingGuestStudioAutoSubmit(key)).toBe(false);
    expect(readPersistedStudioDrafts()[key]?.prompt).toBe('original');
  });

  it('arms, verifies, expires, and cancels one-shot guest studio auto-submit intents cleanly', () => {
    armGuestStudioAutoSubmit('design/text-to-image');
    expect(hasPendingGuestStudioAutoSubmit('design/text-to-image')).toBe(true);
    expect(hasPendingGuestStudioAutoSubmit('sound/music')).toBe(false);

    clearGuestStudioAutoSubmit('sound/music');
    expect(hasPendingGuestStudioAutoSubmit('design/text-to-image')).toBe(true);
    clearGuestStudioAutoSubmit('design/text-to-image');
    expect(hasPendingGuestStudioAutoSubmit('design/text-to-image')).toBe(false);

    armGuestStudioAutoSubmit('sound/music');
    expect(hasPendingGuestStudioAutoSubmit('sound/music', Date.now() + 31 * 60 * 1000)).toBe(false);

    armGuestStudioAutoSubmit('cinema/text-to-video');
    savePersistedStudioDraft('cinema/text-to-video', {
      modality: 'video',
      prompt: 'drone shot over neon city',
      capabilityOptions: { camera: 'fpv' },
      references: [],
    });
    window.history.replaceState({}, '', '/studios/cinema?auth_cancelled=1');
    expect(consumeAuthCancelledFromUrl()).toBe(true);
    expect(hasPendingGuestStudioAutoSubmit('cinema/text-to-video')).toBe(false);
    expect(readPersistedStudioDrafts<{ prompt: string; capabilityOptions?: Record<string, string> }>()['cinema/text-to-video']).toMatchObject({
      prompt: 'drone shot over neon city',
      capabilityOptions: { camera: 'fpv' },
    });
  });

  it('verifies matched, redirect_drift, draft_lost, and cancelled auth returns with Lens + allowlisted stability signals (OPEND-8239)', async () => {
    setCachedCloudDisklessMode(true);
    const captureSpy = vi.spyOn(tracertClient, 'captureTracertEvent').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const stabilityCalls = () => fetchSpy.mock.calls.filter(([url]) => url === '/cloud-api/tracking/stability-signal');
    const remountSignedIn = async () => {
      act(() => root.unmount());
      root = createRoot(host);
      await act(async () => { root.render(<I18nProvider initialLocale="en"><AuthRecoveryNotice signedIn /></I18nProvider>); });
    };
    try {
      // 1. Matched return on intended route with studio draft intact.
      window.history.replaceState({}, '', '/studios/game?tab=featured');
      savePersistedStudioDraft('game/create', { modality: 'game', prompt: 'neon runner', references: [] });
      recordAuthReturnExpectation({ returnTo: '/studios/game?tab=featured', hookId: 'studio_generate' });
      await remountSignedIn();
      expect(readAuthReturnExpectation()).toBeNull();
      expect(captureSpy).toHaveBeenLastCalledWith('auth_return_verified', expect.objectContaining({
        outcome: 'matched', entry_type: 'studio_generate', expected_path: '/studios/game', actual_path: '/studios/game',
        had_draft: true, draft_preserved: true, attachment_dropped: false, stability_module: 'auth',
      }), expect.any(Object));
      expect(stabilityCalls().at(-1)?.[1]).toMatchObject({ credentials: 'omit', keepalive: true, body: JSON.stringify({ signal: 'auth_return_matched' }) });

      // 2. Redirect drift: expected /studios/game?token=secret, landed on '/'.
      recordAuthReturnExpectation({ returnTo: '/studios/game?token=secret', hookId: 'studio_generate' });
      window.history.replaceState({}, '', '/');
      await remountSignedIn();
      expect(captureSpy).toHaveBeenLastCalledWith('auth_return_verified', expect.objectContaining({
        outcome: 'redirect_drift', expected_path: '/studios/game', actual_path: '/',
      }), expect.any(Object));
      expect(String(captureSpy.mock.calls.at(-1)?.[1]?.expected_path)).not.toContain('secret');
      expect(stabilityCalls().at(-1)?.[1]).toMatchObject({ body: JSON.stringify({ signal: 'auth_return_redirect_drift' }) });

      // 3. Draft & attachment lost for one studio key is NOT masked by an unrelated studio draft.
      window.history.replaceState({}, '', '/create/image');
      savePersistedStudioDraft('game/create', { modality: 'game', prompt: 'unrelated game draft', references: [] });
      savePersistedStudioDraft('design/text-to-image', {
        modality: 'image', prompt: 'studio portrait',
        references: [{ name: 'ref.png', reference: { assetId: 'a1', versionId: 'v1' } }],
      });
      recordAuthReturnExpectation({ returnTo: '/create/image', hookId: 'studio_generate' });
      clearPersistedStudioDraft('design/text-to-image');
      await remountSignedIn();
      expect(captureSpy).toHaveBeenLastCalledWith('auth_return_verified', expect.objectContaining({
        outcome: 'draft_lost', had_draft: true, draft_preserved: false, attachment_dropped: true,
      }), expect.any(Object));
      expect(stabilityCalls().at(-1)?.[1]).toMatchObject({ body: JSON.stringify({ signal: 'auth_return_draft_lost' }) });

      // 4. Route template allowlist strips emails/dynamic segments and malformed snapshots never throw.
      expect(normalizeRoutePathForTelemetry('/studios/tv/projects/alice%40example.com/Abc-123_XYZ')).toBe('/studios/tv/*');
      expect(normalizeRoutePathForTelemetry('/studios/design?scene=deck')).toBe('/studios/design');
      expect(normalizeRoutePathForTelemetry('/studios/motion?template=promo')).toBe('/studios/motion');
      expect(normalizeRoutePathForTelemetry('/studios/ads')).toBe('/studios/ads');
      expect(normalizeRoutePathForTelemetry('/unknown-private/secret@corp.com')).toBe('other');
      expect(recordAuthReturnExpectation({ returnTo: '/studios/design?scene=deck' })?.entryType).toBe('design');
      clearAuthReturnExpectation();
      safeSessionStorage()?.setItem(
        AUTH_PENDING_DRAFT_KEY,
        JSON.stringify({ idempotencyKey: 'k1', action: 'generic', returnTo: '/explore', homeDraftSnapshot: { bad: true }, savedAt: Date.now() }),
      );
      expect(recordAuthReturnExpectation({ returnTo: '/explore', hookId: 'header_signin' })?.hadHomeDraft).toBe(false);

      // 5. Cancelled sign-in (?auth_cancelled=1) clears expectation and emits no false alert.
      const priorCaptures = captureSpy.mock.calls.length;
      const priorSignals = stabilityCalls().length;
      recordAuthReturnExpectation({ returnTo: '/studios/game', hookId: 'studio_generate' });
      window.history.replaceState({}, '', '/?auth_cancelled=1');
      await remountSignedIn();
      expect(readAuthReturnExpectation()).toBeNull();
      expect(captureSpy.mock.calls.length).toBe(priorCaptures);
      expect(stabilityCalls().length).toBe(priorSignals);
    } finally {
      clearAuthReturnExpectation();
      setCachedCloudDisklessMode(null);
    }
  });

  it('honors DNT, GPC, and Studio tracking opt-out on stability beacons', () => {
    setCachedCloudDisklessMode(true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
    const origGpc = Object.getOwnPropertyDescriptor(navigator, 'globalPrivacyControl');
    try {
      // DNT=1 suppresses beacon.
      Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' });
      sendAuthReturnStabilitySignal('auth_return_matched');
      expect(fetchSpy).not.toHaveBeenCalled();

      // GPC=true suppresses beacon even when DNT is off.
      Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
      Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
      sendAuthReturnStabilitySignal('auth_return_matched');
      expect(fetchSpy).not.toHaveBeenCalled();

      // Studio tracking opt-out suppresses beacon even when DNT/GPC are off.
      Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: false });
      setMotionTrackingEnabled(false);
      sendAuthReturnStabilitySignal('auth_return_matched');
      expect(fetchSpy).not.toHaveBeenCalled();

      // Re-enabling tracking restores beacon delivery.
      resetMotionTrackingForTests();
      sendAuthReturnStabilitySignal('auth_return_matched');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
      else Reflect.deleteProperty(navigator, 'doNotTrack');
      if (origGpc) Object.defineProperty(navigator, 'globalPrivacyControl', origGpc);
      else Reflect.deleteProperty(navigator, 'globalPrivacyControl');
      resetMotionTrackingForTests();
      setCachedCloudDisklessMode(null);
    }
  });

  it('records expectations from alternate full-page callers, clears back-forward cancellations before inline sign-in, and classifies guest vs expired banners', async () => {
    setCachedCloudDisklessMode(true);
    const captureSpy = vi.spyOn(tracertClient, 'captureTracertEvent').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const assignSpy = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    try {
      // 1. Alternate full-page caller (startPublishSignIn) records expectation before navigation.
      window.history.replaceState({}, '', '/studios/game');
      startPublishSignIn({ hookId: 'publish_signin', entryId: 'e1', studio: 'game', workType: 'game' });
      expect(assignSpy).toHaveBeenCalledTimes(1);
      expect(readAuthReturnExpectation()).toMatchObject({ returnTo: '/studios/game' });

      // 2. Back-forward reload while signed out clears the stale expectation so later inline sign-in emits no false report.
      const navSpy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'back_forward' } as PerformanceEntry]);
      act(() => root.unmount());
      root = createRoot(host);
      await act(async () => { root.render(<I18nProvider initialLocale="en"><AuthRecoveryNotice signedIn={false} /></I18nProvider>); });
      expect(readAuthReturnExpectation()).toBeNull();
      navSpy.mockReturnValue([{ type: 'navigate' } as PerformanceEntry]);
      await act(async () => { root.render(<I18nProvider initialLocale="en"><AuthRecoveryNotice signedIn /></I18nProvider>); });
      expect(captureSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      navSpy.mockRestore();

      // 3. Guest auth_required banner classifies as header_signin (not session_expired), while expired banner classifies as session_expired.
      const navigated: string[] = [];
      act(() => root.unmount());
      root = createRoot(host);
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><AuthRecoveryNotice signedIn={false} onLoginNavigate={(u) => navigated.push(u)} /></I18nProvider>);
      });
      await act(async () => {
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: 'Sign in required.', sessionExpired: false, returnTo: '/explore' });
      });
      const guestBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Sign in with OpenDesign'))!;
      await act(async () => { guestBtn.click(); });
      expect(readAuthReturnExpectation()).toMatchObject({ entryType: 'header_signin', returnTo: '/explore' });

      clearAuthReturnExpectation();
      await act(async () => {
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: 'Session expired.', sessionExpired: true, returnTo: '/explore' });
      });
      const expiredBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Sign in again'))!;
      await act(async () => { expiredBtn.click(); });
      expect(readAuthReturnExpectation()).toMatchObject({ entryType: 'session_expired', returnTo: '/explore' });
      expect(navigated.length).toBe(2);
    } finally {
      clearAuthReturnExpectation();
      setCachedCloudDisklessMode(null);
    }
  });

  it('matches canonical redirect equivalents in matchesAuthReturnPath while preserving resource IDs and exemptions', () => {
    const original = location.pathname + location.search + location.hash;
    try {
      setCachedCloudDisklessMode(true);
      setCloudFeatureOverridesForTest({ opentvCloud: false });

      // Positive canonical equivalence cases
      const positiveCases: readonly [string, string, { ignoreHash?: boolean }?][] = [
        ['/design', '/studios/design'],
        ['/design/prototype', '/studios/design'],
        ['/design/website?utm=1', '/studios/design?utm=1'],
        ['/design/deck', '/studios/design?scene=deck'],
        ['/design/slides?utm=1', '/studios/design?utm=1&scene=deck'],
        ['/agent?mode=design&scene=deck&utm=1', '/studios/design?utm=1&scene=deck'],
        ['/agent?mode=design&scene=prototype', '/studios/design'],
        ['/motion?template=promo', '/studios/motion?template=promo'],
        ['/agent?mode=motion&template=promo', '/studios/motion?template=promo'],
        ['/agent?mode=game&game=g1', '/studios/game?game=g1'],
        ['/agent?b=2&mode=game&game=g1&a=1&auth_cancelled=1', '/studios/game?a=1&game=g1&b=2'],
        ['/game?id=g1&utm=1', '/studios/game?utm=1&game=g1'],
        ['/agent?mode=game&game=g1', '/studios/game?game=g1#comments', { ignoreHash: true }],
        ['/cinema/text-to-video?model=seedance', '/create/text-to-video?model=seedance'],
        ['/sound/sfx?utm=1', '/audio/sfx?utm=1'],
        ['/studios/marketing?utm=1', '/studios/ads?utm=1'],
        ['/studios/3d?skill=three-js', '/skills/three-js'],
        ['/studios/design/projects/proj-1', '/design/projects/proj-1'],
        ['/super-agent/chat-1?a=1', '/agent/chat-1?a=1'],
      ];
      for (const [returnTo, actual, options] of positiveCases) {
        history.replaceState(null, '', actual);
        expect(matchesAuthReturnPath(returnTo, options), `${returnTo} <-> ${actual}`).toBe(true);
      }

      // Negative cases: distinct resource IDs, scenes, hashes, origins, and Tier B exemptions must NOT match
      const negativeCases: readonly [string, string][] = [
        ['/design/projects/a', '/design/projects/b'],
        ['/studios/design/projects/a', '/design/projects/b'],
        ['/studios/game?game=a', '/studios/game?game=b'],
        ['/agent?mode=game&game=a', '/studios/game?game=b'],
        ['/design/deck', '/studios/design'],
        ['/design/deck', '/studios/design?scene=document'],
        ['/agent?mode=game&chat=chat-1', '/studios/game'],
        ['/agent?mode=game&chat=&chat=chat-1', '/studios/game'],
        ['/agent?mode=game&prompt=build+tetris', '/studios/game'],
        ['/agent?mode=game&prompt=&prompt=build+tetris', '/studios/game'],
        ['/agent?mode=game&game=g1', '/studios/game?game=g1#comments'],
        ['/short-drama', '/studios/tv'],
        ['/agent?mode=tv', '/studios/tv'],
        ['https://evil.example/studios/game', '/studios/game'],
      ];
      for (const [returnTo, actual] of negativeCases) {
        history.replaceState(null, '', actual);
        expect(matchesAuthReturnPath(returnTo), `${returnTo} !~ ${actual}`).toBe(false);
      }

      // `/short-drama` and `/agent?mode=tv` match `/studios/tv` ONLY when opentvCloud is enabled
      setCloudFeatureOverridesForTest({ opentvCloud: true });
      history.replaceState(null, '', '/studios/tv?utm=1');
      expect(matchesAuthReturnPath('/short-drama?utm=1')).toBe(true);
      expect(matchesAuthReturnPath('/agent?mode=tv&utm=1')).toBe(true);
    } finally {
      setCloudFeatureOverridesForTest(null);
      setCachedCloudDisklessMode(null);
      history.replaceState(null, '', original);
    }
  });
});

it('saves a prompt with library references in local Studio but not for an unconfirmed hosted account', () => {
  const draft = { privateEpoch: getPrivateStorageEpoch(), modality: 'image', prompt: 'Paper boat',
    references: [{ reference: { assetId: 'asset', versionId: 'version' }, name: 'Boat' }] };
  try {
    setCachedCloudDisklessMode(false);
    savePersistedStudioDraft('image:default', draft);
    savePersistedStudioDraft('image:default', { ...draft, prompt: 'Paper boat at night' });
    expect(readPersistedStudioDrafts<typeof draft>()['image:default'])
      .toEqual({ modality: 'image', prompt: 'Paper boat at night', references: draft.references });
    setCachedCloudDisklessMode(true);
    savePersistedStudioDraft('image:default', draft);
    expect(readPersistedStudioDrafts()['image:default']).toBeUndefined();
  } finally {
    setCachedCloudDisklessMode(null);
    clearPersistedStudioDraft('image:default');
  }
});
