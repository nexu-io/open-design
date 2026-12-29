import { generateRandomUuid } from '../../../../tracking/v2/contract.ts';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from '../trackingV2';
import { publicUrl } from '../../utils/publicBase';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL_PLATFORM_CATALOG, type ChannelPlatform } from '../../../../shared/channels';
import { readStorage, writeStorage } from '../../gameHostBoundary/storage';
import { isDesktopApp, startDesktopBrowserLogin } from '../../utils/platformHost';
import { isEmbeddedAuthEnabled } from '../../utils/cloudRuntime';
import { hostedPopupApi } from '../../utils/hostedPopup';
import { buildLoginUrl } from '../accountLogin';
import {
  AUTH_INTENT_CANCELLED_EVENT,
  currentReturnToPath,
  matchesAuthReturnPath,
  ODI_LOGIN_INTENT_KEY,
} from '../authRecoveryStore';
import { hasEntitlementModalListeners, openEntitlementModal } from '../entitlementModalBus';
import { STUDIO_LOGOUT_REVISION } from '../privateAccountStorage';
import {
  isPrivateAccountSignOutDispatch,
  subscribePrivateAccountChanged,
  subscribePrivateStorageInvalidation,
} from '../swrCache';

export type GuestSettings = { name?: string; persona?: string; proactivePushEnabled?: boolean };

function isSettings(value: unknown): value is GuestSettings {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length && Object.entries(value).every(([field, entry]) =>
      field === 'proactivePushEnabled' ? typeof entry === 'boolean'
        : (field === 'name' || field === 'persona') && typeof entry === 'string' && entry.trim()));
}

export type GuestView = 'activity' | 'files' | 'memory' | 'schedules';
export type DrawerIntent =
  | { tab: GuestView; input?: never }
  | { tab: 'customize'; input: GuestSettings };

function isDrawerIntent(value: unknown): value is DrawerIntent {
  if (!value || typeof value !== 'object' || !('tab' in value)) return false;
  if (!('input' in value)) return ['activity', 'files', 'memory', 'schedules'].some(tab => tab === value.tab);
  return value.tab === 'customize' && isSettings(value.input);
}

type Action = DrawerIntent | 'send' | 'channels' | ChannelPlatform | null;
type Intent = { action: Action; draft: string; returnTo: string; expires: number; cancelled?: boolean; logoutRev?: string };
const key = ODI_LOGIN_INTENT_KEY;

function currentLogoutRevision(): string {
  try {
    return readStorage('local', STUDIO_LOGOUT_REVISION) ?? '';
  } catch {
    return '';
  }
}

function save(intent: Intent | null) {
  try {
    writeStorage('session', key, intent ? JSON.stringify(intent) : null);
  } catch {
    // fail-open: popup sign-in can continue with the in-memory draft.
  }
}

function readRedirect(): Intent | null {
  try {
    const raw = readStorage('session', key);
    if (!raw) return null;
    writeStorage('session', key, null);
    const value = JSON.parse(raw) as Intent;
    if (typeof value.returnTo !== 'string' || !matchesAuthReturnPath(value.returnTo) || !(value.expires > Date.now()) || typeof value.draft !== 'string') return null;
    if ((value.logoutRev ?? '') !== currentLogoutRevision()) return null;
    if (isDrawerIntent(value.action) || value.action === null || value.action === 'send' || value.action === 'channels'
      || CHANNEL_PLATFORM_CATALOG.some(item => item.id === value.action)) return value;
  } catch {
    // fail-open: unavailable or invalid storage must never trigger a send.
  }
  return null;
}

export function useOdiGuestLogin({
  draft, restore, onSignIn, ready, guest, channelsReady, send, connect, manage, resumeDrawer, restoreDrawer,
}: {
  draft: string;
  restore: (value: string) => void;
  onSignIn?: () => void;
  ready: boolean;
  guest: boolean;
  channelsReady: boolean;
  resumeDrawer: (intent: DrawerIntent) => void;
  restoreDrawer: (intent: DrawerIntent) => void;
  send: () => void;
  connect: (platform: ChannelPlatform) => void;
  manage: () => void;
}) {
  const signInEntryIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!guest) return;
    const { entryId } = trackV2ElementViewedWithEntryId(
      {
        page: 'chat',
        scene: 'odi',
        area: 'odi_chat',
        element: 'sign_in',
        hook_id: 'odi_signin',
      },
      { studio: 'odi', workType: 'none', viewKey: 'odi_signin' },
    );
    if (entryId) signInEntryIdRef.current = entryId;
  }, [guest]);

  const [prompt, setPrompt] = useState<Intent | null>(null);
  const pending = useRef<Intent | null>(null);
  const redirected = useRef(false);
  useEffect(() => {
    const saved = readRedirect();
    if (!saved) return;
    restore(saved.draft);
    if (new URLSearchParams(window.location.search).get('auth_cancelled') === '1') saved.cancelled = true;
    pending.current = saved;
    redirected.current = true;
  }, [restore]);

  const cancel = useCallback(() => {
    setPrompt(null);
    pending.current = null;
    redirected.current = false;
    save(null);
  }, []);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !pending.current) return;
      cancel();
    };
    const onIntentCancelled = () => {
      cancel();
    };
    const unsubscribeAccount = subscribePrivateAccountChanged(() => {
      if (isPrivateAccountSignOutDispatch()) cancel();
    });
    const unsubscribeStorage = subscribePrivateStorageInvalidation((leavingAccount) => {
      if (leavingAccount) cancel();
    });
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener(AUTH_INTENT_CANCELLED_EVENT, onIntentCancelled);
    return () => {
      unsubscribeAccount();
      unsubscribeStorage();
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener(AUTH_INTENT_CANCELLED_EVENT, onIntentCancelled);
    };
  }, [cancel]);

  useEffect(() => {
    const intent = pending.current;
    if (!intent) return;
    if (redirected.current && (guest || intent.cancelled)) {
      if (isDrawerIntent(intent.action)) restoreDrawer(intent.action);
      cancel();
      return;
    }
    if (!intent.action) return;
    if (!ready) return;
    if (typeof intent.action === 'object') {
      cancel();
      if (intent.expires > Date.now()) resumeDrawer(intent.action);
      return;
    }
    if (intent.action !== 'send' && !channelsReady) return;
    // Consume before sending so repeated account notifications cannot replay the same action.
    cancel();
    if (intent.expires <= Date.now() || intent.draft !== draft) return;
    if (intent.action === 'send') send();
    else if (intent.action === 'channels') manage();
    else if (intent.action) connect(intent.action);
  });

  function signIn(action: Action = null) {
    const returnTo = currentReturnToPath();
    const intent: Intent = {
      action,
      draft,
      returnTo,
      expires: Date.now() + 10 * 60_000,
      logoutRev: currentLogoutRevision(),
    };
    if (!onSignIn && !isDesktopApp() && !hostedPopupApi && !isEmbeddedAuthEnabled()) {
      setPrompt(intent);
      return;
    }
    startLogin(intent);
  }

  function startLogin(intent: Intent) {
    const { returnTo } = intent;
    setPrompt(null);
    pending.current = intent;
    redirected.current = false;
    const entryId = signInEntryIdRef.current ?? generateRandomUuid();
    signInEntryIdRef.current = entryId;
    trackV2ElementClicked(
      {
        page: 'chat',
        scene: 'odi',
        area: 'odi_chat',
        element: 'sign_in',
        hook_id: 'odi_signin',
        entry_id: entryId,
      },
      { studio: 'odi', workType: 'none' },
    );
    if (onSignIn) return onSignIn();
    if (hasEntitlementModalListeners()) {
      openEntitlementModal({
        mode: 'guest',
        hookId: 'odi_signin',
        entryId,
        signInClickTracked: true,
        attribution: { studioId: 'odi', workType: 'none', signInClickReported: true },
        returnTo,
        // The local Studio proxy only supports loopback callbacks for full-page sign-in.
        preferPopup: !import.meta.env.DEV || Boolean(hostedPopupApi || isEmbeddedAuthEnabled()),
        onBeforeAuthRedirect: () => { if (pending.current === intent) save(intent); },
        onAuthSuccess: () => { save(null); },
        onAuthCancel: () => {
          if (pending.current !== intent) return;
          cancel();
        },
      }, { signInClickReported: true });
      return;
    }
    const loginUrl = buildLoginUrl(returnTo, { hookId: 'odi_signin', entryId, studio: 'odi', workType: 'none' });
    if (isDesktopApp()) {
      void startDesktopBrowserLogin({ loginUrl, returnTo });
      return;
    }
    save(intent);
    window.location.assign(publicUrl(loginUrl));
  }

  return { signIn, cancel, prompt, dismiss: () => setPrompt(null), confirm: () => { if (prompt) startLogin(prompt); } };
}
