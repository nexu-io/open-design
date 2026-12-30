import type { AuthProviders } from './EmbeddedAuthForm';
import { claimHostedPopup, hostedPopupApi } from '../utils/hostedPopup';
import { publicUrl } from '../utils/publicBase';
import { hostedPopupClient, signInAttribution, socialProviders, type Provider } from '../api/hostedPopup';
import { buildLoginUrl } from './accountLogin';
import { cancelAuthPendingIntent, recordAuthReturnExpectation } from './authRecoveryStore';
import { isSignInTrackingSuppressed, markOdSilentSignInResolved, odSilentSignInFrame, silentSignInFrameUrl } from './odSilentSignIn';
import { createAuthPopupAttemptId, openAuthPopup } from './popupAuth';
import { retireStudioDrafts } from './studioDraftSession';
import { getV2ActivePageContext } from './trackingV2';
import { dispatchPrivateAccountChanged, getPrivateStorageEpoch, subscribePrivateAccountChanged } from './swrCache';

interface Options {
  returnTo: string;
  hookId: string;
  entryId?: string;
  studioId?: string;
  workType?: string;
  onEmailExpired?: () => void;
  onExchanging?: () => void;
  /** Keep an active explicit send/generate/remix auto-submit intent across this login attempt. */
  preserveAutoSubmit?: boolean;
  disconnect: (providerFailed: boolean | 'github_email_unverified') => void;
  beforeRedirect: () => void;
  complete: (result: { method: 'provider' } | { method: 'email'; ownerEpoch?: number }) => void;
  cancel: () => void;
}

/** Own a single guest dialog, including any later silent exchange or redirect. */
export function beginStudioLogin(options: Options) {
  const api = hostedPopupApi;
  const attribution = {
    hookId: options.hookId, entryId: options.entryId ?? crypto.randomUUID(),
    studioId: options.studioId ?? getV2ActivePageContext()?.studio, workType: options.workType,
  };
  // Keep an opt-out for this attempt even if the opener's URL or preferences change.
  let trackingSuppressed = isSignInTrackingSuppressed();
  function loginUrl(popupAttemptId?: string) {
    trackingSuppressed ||= isSignInTrackingSuppressed();
    return new URL(buildLoginUrl(options.returnTo, {
      ...attribution, trackingSuppressed, ...(popupAttemptId && { popup: true, popupAttemptId }),
    }), location.origin);
  }
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  const cancel = () => {
    if (signal.aborted) return;
    abort();
    options.cancel();
  };
  // The guest typed this draft for the popup account. First sign-in adopts guest drafts,
  // so another confirmed account must not inherit the text.
  const rejectAccount = () => {
    cancel();
    retireStudioDrafts();
  };
  let current = () => !signal.aborted;
  let emailSelected = false;
  const fallback = () => {
    if (!current()) return;
    abort();
    // An interrupted email exchange or unrelated header sign-in must never auto-resume on fallback.
    if (!options.preserveAutoSubmit || emailSelected) cancelAuthPendingIntent();
    options.beforeRedirect();
    const login = loginUrl();
    // An interrupted email exchange must never silently adopt a different browser account.
    if (emailSelected) login.searchParams.set('prompt', 'login');
    recordAuthReturnExpectation({ returnTo: options.returnTo, hookId: options.hookId });
    window.location.assign(publicUrl(login.href));
  };
  try {
    if (!api) throw new Error('Login unavailable');
    current = claimHostedPopup(cancel, signal, options.preserveAutoSubmit ? rejectAccount : cancel);
  } catch {
    queueMicrotask(fallback);
  }
  markOdSilentSignInResolved();
  if (!options.preserveAutoSubmit) cancelAuthPendingIntent();
  // A guest probe can confirm this exchange before its own summary is decoded.
  let expectedLogin: string | undefined;
  const unsubscribe = subscribePrivateAccountChanged(verifiedLogin => {
    if (verifiedLogin && expectedLogin && verifiedLogin !== expectedLogin) rejectAccount();
    else if (!verifiedLogin || verifiedLogin !== expectedLogin) cancel();
  });
  let waitingForProvider = false;
  let exchanging = false;
  const deadline = window.setTimeout(() => {
    if (signal.aborted) return;
    if (!emailSelected || waitingForProvider || exchanging || !options.onEmailExpired) return cancel();
    abort();
    options.onEmailExpired();
  }, 10 * 60_000);
  signal.addEventListener('abort', () => {
    retirePopup();
    unsubscribe();
    window.clearTimeout(deadline);
  }, { once: true });

  const client = hostedPopupClient(signal);
  async function providers(): Promise<AuthProviders> {
    const data = await client.providers();
    const providers = socialProviders.filter(p => Array.isArray(data.providers) && data.providers.includes(p));
    const siteKey = data.turnstile?.siteKey;
    if (Array.isArray(data.providers) && data.providers.includes('email') && data.turnstile?.enabled === true &&
        typeof siteKey === 'string' && siteKey.trim()) {
      return { providers: [...providers, 'email'], forgotPasswordUrl: new URL('/cloud/forgot-password', location.origin).href,
        turnstile: { enabled: true, siteKey } };
    }
    if (!providers.length) throw new Error('No providers');
    return { providers, turnstile: { enabled: false } };
  }

  let activePopup: AbortController | undefined;
  function retirePopup() {
    waitingForProvider = false;
    activePopup?.abort();
    activePopup = undefined;
  }
  async function exchangeSession(expectedEmail?: string, popupId?: string) {
    if (!current() || exchanging) return;
    exchanging = true;
    options.onExchanging?.();
    retirePopup();
    const timer = window.setTimeout(fallback, 45_000);
    try {
      const expected = await client.account(expectedEmail);
      if (!current()) return;
      expectedLogin = expected.appUserId;
      if (!await odSilentSignInFrame.run(silentSignInFrameUrl(popupId, trackingSuppressed), 12_000, signal, popupId)) return fallback();
      if (!current()) return;
      const actual = await client.account(expectedEmail);
      // A redirect can restore an armed send under the replacement session.
      if (actual.appUserId !== expected.appUserId || actual.sessionId !== expected.sessionId) {
        if (!options.preserveAutoSubmit) return fallback();
        return actual.appUserId !== expected.appUserId ? rejectAccount() : cancel();
      }
      const { syncHostedAccountAfterSignIn } = await import('./AccountSettings');
      if (!current()) return;
      const confirmed = await syncHostedAccountAfterSignIn(account => {
        if (account.appUserId === actual.appUserId) return current();
        if (options.preserveAutoSubmit) rejectAccount();
        return false;
      });
      if (!confirmed) return fallback();
      if (!current()) return;
      // A confirmed login can close the dialog even if there is insufficient
      // evidence to carry a guest action into the signed-in workspace.
      const emailOwnerEpoch = expectedEmail && confirmed.userId && typeof confirmed.user?.email === 'string'
        && confirmed.user.email.trim().toLowerCase() === expectedEmail.trim().toLowerCase()
        ? getPrivateStorageEpoch() : undefined;
      abort();
      if (!options.preserveAutoSubmit) cancelAuthPendingIntent();
      dispatchPrivateAccountChanged(false);
      options.complete(expectedEmail === undefined ? { method: 'provider' } : { method: 'email', ownerEpoch: emailOwnerEpoch });
    } catch {
      fallback();
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function popup(provider: Provider) {
    if (!current() || exchanging || waitingForProvider) return;
    retirePopup();
    waitingForProvider = true;
    activePopup = new AbortController();
    const popupSignal = activePopup.signal;
    const providerClient = hostedPopupClient(popupSignal);
    const id = 'studio_' + createAuthPopupAttemptId();
    const owns = () => current() && !popupSignal.aborted;
    const callback = loginUrl(id);
    callback.searchParams.set('prompt', 'none');
    const ready = async () => owns() && await providerClient.ready(id) && owns();
    let disconnected = false;
    const unlock = (providerFailed: boolean | 'github_email_unverified' = false) => {
      if (!owns()) return;
      waitingForProvider = false;
      options.disconnect(providerFailed);
    };
    try {
      const outcome = await openAuthPopup(callback.href, {
        attemptId: id, signal: popupSignal, requireWindowSource: true, timeoutMs: 8 * 60_000,
        prepareUrl: () => providerClient.authorization(provider, callback, id),
        verifySessionOnClose: ready, focusVerifyCooldownMs: 0,
        onPopupDisconnected: () => { disconnected = true; unlock(); },
      });
      if (!owns()) return;
      if (outcome.kind === 'github_email_unverified') {
        if (provider !== 'github') return unlock(true);
        // Let the server retire this popup before an email retry starts silent sign-in.
        try {
          await providerClient.cancel(id);
        } catch {
          // fail-open: keep the confirmed guidance. A pending transaction still blocks silent sign-in.
        }
        return unlock(outcome.kind);
      }
      if (outcome.kind === 'provider-error') return unlock(true);
      if (outcome.kind === 'cancelled' || outcome.kind === 'closed' || (outcome.kind === 'timeout' && disconnected)) {
        unlock();
        return;
      }
      if (outcome.kind !== 'success') return fallback();
      const confirmed = outcome.verifiedViaSession || await ready();
      if (!owns()) return;
      if (!confirmed) return fallback();
      await exchangeSession(undefined, id);
    } catch {
      if (owns()) fallback();
    }
  }

  // Use the same normalized fields as social sign-in, reevaluating consent at each step.
  function emailAttribution(attemptId?: string) {
    const login = loginUrl();
    return signInAttribution(login.searchParams, attemptId);
  }
  const chooseEmail = () => {
    if (!current() || exchanging) return false;
    emailSelected = true;
    return true;
  };
  return { signal, current, abort, fallback, providers, popup, retirePopup, chooseEmail, emailAttribution, exchange: (expectedEmail: string) => exchangeSession(expectedEmail) };
}
