import { useV2RouteContext } from '../router/V2RouteContext';
import { reportEntitlementPrimaryClick } from './entitlementPrimaryClick';
import { newCampaignEntryId } from './campaignAttribution';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert } from 'open-design-ui/alert';
import { authCaptureAttributes } from '../../../packages/observability/auth-privacy';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { buildLoginUrl, probeHostedAccountAfterSignIn, useAccountSummary } from './AccountSettings';
import { beginGuestRecoveryLogin, cancelAuthPendingIntent, clearAuthReturnExpectation, clearGuestStudioAutoSubmit, currentReturnToPath, readAuthPendingDraft, recordAuthReturnExpectation, saveAuthPendingDraft } from './authRecoveryStore';
import { EmbeddedAuthForm, type EmbeddedAuthFormProps } from './EmbeddedAuthForm';
import { stopExploreClarityForSignIn } from './exploreClarity';
import { SignInShowcase } from './SignInShowcase';
import { showcaseQuery } from './signInShowcaseLoader';
import { useShownStudioTheme } from '../utils/studioTheme';
import type { EntitlementPromoModalProps } from './EntitlementPromoModal';
import { MotionGoogleOneTap } from './googleOneTap';
import { startAmrSessionSync } from './amrSessionSync';
import './EmbeddedLoginModal.css';
import { hostedPopupApi } from '../utils/hostedPopup';
import { ProviderNetworkError } from '../api/hostedPopup';
import { directEmail } from '../api/directEmail';
import { isCurrentPrivateStorageEpoch } from './swrCache';
import { beginStudioLogin } from './hostedPopupLogin';
import { publicUrl } from '../utils/publicBase';
import { RiCloseLine, RiLoader4Line } from 'open-design-ui/icons';

// Keep every direct sign-in control inside the same private surface.
const directCaptureAttributes = hostedPopupApi ? {
  'data-studio-auth-private': '',
  'data-tracert-ignore': '',
  'data-tracert-mask': '',
  'data-ph-no-capture': '',
  'data-sentry-block': '',
  'data-sentry-mask': '',
  'data-clarity-mask': 'true',
} : undefined;

type Begin = EmbeddedAuthFormProps['providers'] & { attemptId?: string; embeddedEmailEnabled: boolean };
type Start = { kind: 'password' | 'register' | 'set_password' };
type Verify = { stage: 'profile'; needsName: boolean };

async function request<T>(action: string, body: object = {}, attemptId?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/auth/embedded/${action}`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(attemptId ? { 'x-embedded-attempt': attemptId } : {}) },
      body: JSON.stringify(body),
      ...(action === 'cancel' || action === 'finish' ? { keepalive: true } : {}),
    });
  } catch { throw { code: 'AUTH_UNAVAILABLE' }; }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw { code: data?.code ?? 'AUTH_UNAVAILABLE', status: response.status, retryAfterSeconds: data?.retryAfterSeconds };
  return data as T;
}

const completeGoogleAttempt = (action: 'cancel' | 'finish', challengeId: string | null) => challengeId
  ? fetch(`/auth/one-tap/${action}`, { method: 'POST', credentials: 'same-origin', headers: { 'x-one-tap-challenge': challengeId }, keepalive: true, signal: AbortSignal.timeout(3000) }).catch(() => undefined)
  : Promise.resolve(undefined);

function isGameInteraction(pending: EntitlementPromoModalProps['pendingRedirectDraft']) {
  return pending?.action === 'game_reaction' || pending?.action === 'game_favorite';
}

function isAutoResumeDraftAction(pending: EntitlementPromoModalProps['pendingRedirectDraft']) {
  return isGameInteraction(pending)
    || pending?.action === 'remix_game'
    || pending?.action === 'create_brief';
}

function isResumableAuthAction(props: EntitlementPromoModalProps): boolean {
  // Legacy game drafts are restore-only, even when opened from a generation hook.
  if (props.pendingRedirectDraft?.action === 'create_game') return false;
  return isAutoResumeDraftAction(props.pendingRedirectDraft)
    || (props.hookId === 'studio_generate' && (!hostedPopupApi || !props.pendingRedirectDraft))
    || props.hookId === 'template_use';
}

function preserveDraft(
  props: EntitlementPromoModalProps,
  returnTo: string,
  savePending = !isGameInteraction(props.pendingRedirectDraft),
  keepAutoResume = false,
) {
  if (props.hookId !== 'studio_generate') clearGuestStudioAutoSubmit();
  const pending = props.pendingRedirectDraft;
  const preserveAuto = keepAutoResume && isAutoResumeDraftAction(pending);
  if (pending && savePending) saveAuthPendingDraft({ ...pending, returnTo, autoResume: preserveAuto });
  props.onBeforeAuthRedirect?.();
  // Always disarm an unrelated pre-existing authoring draft when signing in for a game like/favorite
  // or a non-resumable hook like header_signin.
  if (!keepAutoResume || isGameInteraction(pending)) {
    const draft = readAuthPendingDraft();
    if (draft?.autoResume && (!keepAutoResume || !isGameInteraction(draft))) {
      saveAuthPendingDraft({ ...draft, autoResume: false });
    }
  }
}

async function resumePostAuthAction(props: EntitlementPromoModalProps) {
  if (!isResumableAuthAction(props) || !props.onAuthSuccess) return;
  try { await props.onAuthSuccess(); } catch {
    // fail-open: The interaction owns its error feedback and the account is already confirmed.
  }
}

export function EmbeddedLoginModal(props: EntitlementPromoModalProps) {
  const { locale, t } = useI18n();
  const theme = useShownStudioTheme();
  const { account, error: accountError } = useAccountSummary({ enabled: !hostedPopupApi });
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const onBackdrop = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget || event.button !== 0) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom;
  };
  const opener = useRef<HTMLElement | null>(null);
  const recordingBlocked = useRef(false);
  const [showcaseVisible, setShowcaseVisible] = useState(() => window.matchMedia?.(showcaseQuery).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(showcaseQuery);
    if (!query) return;
    const update = () => setShowcaseVisible(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const [configuration, updateConfiguration] = useState<Begin | null>(null);
  // A configuration request may complete after a failed page-cache restore.
  const setConfiguration = (next: Begin | null) => updateConfiguration(recordingBlocked.current ? null : next);
  const [providerFailed, setProviderFailed] = useState<boolean | 'github_email_unverified'>(false);
  const [failed, setFailed] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [attemptVersion, setAttemptVersion] = useState(0);
  const [emailExpired, setEmailExpired] = useState(false);
  const [savedEmail, setSavedEmail] = useState('');
  const [googleError, setGoogleError] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [googleNode, setGoogleNode] = useState<HTMLDivElement | null>(null);
  const [emailStarted, setEmailStarted] = useState(false);
  const closed = useRef(false);
  const committed = useRef(false);
  // The signal identifies one email attempt in memory. A restart cannot reclaim a consumed click.
  const interactionOwner = useRef<'guest' | AbortSignal | null>('guest');
  const [manualSubmit, setManualSubmit] = useState(false);
  const passwordRefused = useRef(false);
  const openingProviderStarted = useRef(false);
  const providerBusy = useRef(false);
  const automatic = Boolean(hostedPopupApi && props.resumeNotice);
  const cancelInteraction = () => {
    if (!props.onOfferContinue && !isResumableAuthAction(props)) return;
    interactionOwner.current = null;
    if (automatic) setManualSubmit(true);
    cancelAuthPendingIntent();
  };
  const redirectIntent = useRef(false);
  const activeId = useRef<string | null>(null);
  const googleChallenge = useRef<string | null>(null);
  const returnTo = props.returnTo ?? currentReturnToPath();
  const [direct, setDirect] = useState<ReturnType<typeof beginStudioLogin> & ReturnType<typeof directEmail>>();
  const routeCtx = useV2RouteContext({ page: 'studio' });
  const [fallbackEntry] = useState(() => hostedPopupApi && !props.entryId ? newCampaignEntryId() : undefined);
  const entryId = props.entryId ?? fallbackEntry;
  const reported = useRef(false);
  useEffect(() => { reported.current = false; }, [props.open, entryId]);
  const reportPrimaryClick = () => {
    if (reported.current || props.attribution?.signInClickReported || !entryId) return;
    reported.current = true;
    reportEntitlementPrimaryClick(true, props.hookId, entryId, props.attribution, routeCtx);
  };
  const latest = useRef(props);
  latest.current = props;
  const saveForRedirect = useRef<() => void>(() => {});
  const supportsFedCM = !hostedPopupApi && typeof window !== 'undefined' && 'IdentityCredential' in window;
  useLayoutEffect(() => {
    if (!props.open) return;
    const checkRecording = () => {
      if (stopExploreClarityForSignIn()) return;
      recordingBlocked.current = true;
      setConfiguration(null);
      setFailed(true);
    };
    checkRecording();
    if (!dialog.current?.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.current?.showModal();
    }
    window.addEventListener('pageshow', checkRecording);
    return () => window.removeEventListener('pageshow', checkRecording);
  }, [props.open]);
  useEffect(() => {
    const modal = dialog.current;
    if (!props.open || !modal || !window.matchMedia?.('(pointer: coarse)').matches) return;
    const viewport = window.visualViewport;
    const target = viewport ?? window;
    let height = viewport?.height ?? window.innerHeight;
    const revealField = () => {
      const previous = height;
      height = viewport?.height ?? window.innerHeight;
      const field = document.activeElement;
      if (height >= previous || window.matchMedia?.(showcaseQuery).matches || !modal.open ||
          !(field instanceof HTMLInputElement) || !modal.contains(field)) return;
      const bounds = modal.getBoundingClientRect();
      const offset = viewport?.offsetTop ?? 0;
      const top = Math.max(bounds.top + modal.clientTop, offset);
      const bottom = Math.min(bounds.bottom - modal.clientTop, offset + height);
      const input = field.getBoundingClientRect();
      if (bottom <= top || (input.top >= top && input.bottom <= bottom)) return;

      // Keep the action visible too when it fits, without moving an already visible field.
      const action = field.form?.querySelector('button[type="submit"]')?.getBoundingClientRect();
      const end = action && action.bottom - input.top <= bottom - top ? action.bottom : input.bottom;
      if (modal.scrollHeight <= modal.clientHeight && viewport && height < window.innerHeight) {
        // A visual-only shrink may leave no scroll range inside the dialog.
        field.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      } else {
        modal.scrollTop += input.top < top ? Math.floor(input.top - top) : Math.ceil(end - bottom);
      }
    };
    target.addEventListener('resize', revealField);
    return () => target.removeEventListener('resize', revealField);
  }, [props.open]);
  useEffect(() => {
    providerBusy.current = false;
    setEmailExpired(false);
    setProviderFailed(false);
    passwordRefused.current = false;
    if (!props.open) { openingProviderStarted.current = false; interactionOwner.current = 'guest'; setManualSubmit(false); setSavedEmail(''); return; }
    setConfiguration(null);
    setFailed(recordingBlocked.current);
    setGoogleError(false);
    setGoogleReady(false);
    setEmailStarted(false);
    setRedirecting(false);
    let disposed = false;
    closed.current = false;
    committed.current = false;
    if (recordingBlocked.current) return;
    activeId.current = null;
    googleChallenge.current = null;
    if (props.hookId !== 'studio_generate') clearGuestStudioAutoSubmit();
    if (hostedPopupApi) {
      const originalInteraction = latest.current.onAuthSuccess;
      const offer = latest.current.onOfferContinue;
      const attempt = beginStudioLogin({
        returnTo, hookId: props.hookId, entryId, studioId: props.attribution?.studioId, workType: props.attribution?.workType,
        // A reaction or favorite owns its own callback, never an earlier composer submission.
        preserveAutoSubmit: isResumableAuthAction(latest.current) && !isGameInteraction(latest.current.pendingRedirectDraft),
        requireWorkspace: automatic,
        onEmailExpired: () => setEmailExpired(true),
        onExchanging: () => setRedirecting(true),
        beforeRedirect: blocked => {
          if (latest.current.canRedirect?.() === false) return false;
          setRedirecting(true);
          // A failed or mismatched exchange must not carry consent into a second sign-in.
          const carry = interactionOwner.current === 'guest' && (blocked || !openingProviderStarted.current);
          if (!carry || originalInteraction !== latest.current.onAuthSuccess) interactionOwner.current = null;
          saveForRedirect.current();
        },
        cancel: () => latest.current.onClose(),
        disconnect: failed => {
          providerBusy.current = false;
          setProviderFailed(failed);
          setRedirecting(false);
        },
        complete: async result => {
          if (closed.current || committed.current) return;
          committed.current = true;
          const current = latest.current;
          const owner = interactionOwner.current;
          interactionOwner.current = null;
          const verified = result.ownerEpoch !== undefined && isCurrentPrivateStorageEpoch(result.ownerEpoch);
          const mayResume = current.onAuthSuccess === originalInteraction && (result.method === 'provider'
            ? owner === 'guest' && (!automatic || verified)
            : !passwordRefused.current && owner === attempt.signal && verified);
          // Home composers provide their draft only through the save callback.
          try {
            preserveDraft(
              current,
              returnTo,
              !(mayResume && Boolean(current.onAuthSuccess) && isResumableAuthAction(current)),
              mayResume && isResumableAuthAction(current),
            );
          } catch {
            // fail-open: A draft storage error cannot undo a confirmed session or block the original action.
          }
          // The save callback can write the original auto-send flag back after an email change.
          if (!mayResume) cancelAuthPendingIntent();
          if (mayResume && offer && current.onOfferContinue === offer) {
            try { await offer(); } catch {
              // fail-open: Navigation failures must not undo a confirmed login.
            }
          } else if (mayResume) await resumePostAuthAction(current);
          if (!closed.current) (current.onCompleted ?? current.onClose)();
        },
      });
      setDirect({ ...attempt, ...directEmail(attempt) });
      void attempt.providers().then(result => {
        if (attempt.current()) setConfiguration({ ...result, embeddedEmailEnabled: result.providers.includes('email') });
      }).catch(error => {
        if (!attempt.current()) return;
        if (error instanceof ProviderNetworkError) setFailed(true);
        else attempt.fallback();
      });
      return () => { closed.current = true; attempt.abort(); };
    }
    void request<Begin>('begin').then(result => {
      if (disposed) { void request('cancel', {}, result.attemptId).catch(() => undefined); return; }
      activeId.current = result.attemptId ?? null;
      setConfiguration(result);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      closed.current = true;
      redirectIntent.current = false;
      if (!committed.current) {
        if (activeId.current) void request('cancel', {}, activeId.current).catch(() => undefined);
        void completeGoogleAttempt('cancel', googleChallenge.current);
      }
    };
  }, [attemptVersion, automatic, props.open, props.hookId, entryId, props.attribution?.studioId, props.attribution?.workType, returnTo]);

  const saveInteraction = () => {
    const pending = props.pendingRedirectDraft;
    const saved = readAuthPendingDraft();
    if (!pending || !isAutoResumeDraftAction(pending)) return;
    // Preserve an unrelated authoring draft over a game like/favorite click.
    if (isGameInteraction(pending) && saved && !isGameInteraction(saved)) return cancelAuthPendingIntent();
    saveAuthPendingDraft({ ...pending, returnTo, autoResume: true });
  };
  saveForRedirect.current = () => {
    const keepAuto = interactionOwner.current === 'guest' && isResumableAuthAction(props);
    preserveDraft(props, returnTo, !isGameInteraction(props.pendingRedirectDraft), keepAuto);
    if (interactionOwner.current !== 'guest') cancelInteraction();
    else saveInteraction();
  };
  const restart = (address?: string) => {
    if (direct && (savedEmail || props.onOfferContinue || automatic)) cancelInteraction();
    setSavedEmail(address ?? '');
    direct?.abort();
    setConfiguration(null);
    setFailed(false);
    setEmailStarted(false);
    setAttemptVersion(value => value + 1);
  };
  const close = () => {
    const target = opener.current;
    dialog.current?.close();
    // Some browsers lose focus during teardown. Respect any focus chosen by the caller.
    queueMicrotask(() => {
      if (target?.isConnected && document.activeElement === document.body) target.focus({ preventScroll: true });
    });
    direct?.abort();
    closed.current = true;
    redirectIntent.current = false;
    if (direct && committed.current) (props.onCompleted ?? props.onClose)();
    else props.onClose();
  };
  const hosted = async () => {
    if (redirectIntent.current || closed.current || committed.current) return;
    if (props.canRedirect?.() === false) return close();
    const keepAuto = interactionOwner.current === 'guest' && isResumableAuthAction(props);
    preserveDraft(props, returnTo, !isGameInteraction(props.pendingRedirectDraft), keepAuto);
    setRedirecting(true);
    redirectIntent.current = true;
    closed.current = true;
    await completeGoogleAttempt('cancel', googleChallenge.current);
    if (!redirectIntent.current) return;
    // Restore explicit game/send/remix clicks on a full-page redirect, without replacing
    // an unrelated authoring draft with a game reaction/favorite click.
    if (keepAuto) saveInteraction();
    // The hosted login route independently invalidates the embedded and One Tap attempts.
    beginGuestRecoveryLogin();
    recordAuthReturnExpectation({ returnTo, hookId: props.hookId, action: props.pendingRedirectDraft?.action });
    window.location.assign(publicUrl(buildLoginUrl(returnTo, { hookId: props.hookId, entryId: props.entryId })));
  };
  const authenticated = async (options: { viaGoogle?: boolean } = {}) => {
    if (closed.current || committed.current) return;
    const resumeAction = Boolean(isResumableAuthAction(props) && props.onAuthSuccess);
    const keepAuto = isResumableAuthAction(props);
    // Same-page resumable actions use their live callback, not the redirect recovery store.
    preserveDraft(props, returnTo, !resumeAction, keepAuto);
    const guestRecovery = beginGuestRecoveryLogin();
    const confirmed = await probeHostedAccountAfterSignIn();
    if (guestRecovery && !confirmed) cancelAuthPendingIntent();
    if (closed.current || committed.current) return;
    if (!confirmed) throw { code: 'AUTH_UNAVAILABLE' };
    committed.current = true;
    // Inline / FedCM sign-in completed on-page; clear any stale full-page return expectation.
    clearAuthReturnExpectation();
    if (activeId.current) void request('finish', {}, activeId.current).catch(() => undefined);
    const googleFinished = completeGoogleAttempt('finish', googleChallenge.current);
    // A Google sign-in may restore the AMR browser session only after the account was confirmed.
    if (options.viaGoogle) void googleFinished.then(() => startAmrSessionSync());
    window.dispatchEvent(new Event('motion:account-changed'));
    // Replay the explicit send/generate/remix/game click once after account-scoped consumers advance.
    if (resumeAction) await resumePostAuthAction(props);
    if (closed.current) return;
    (props.onCompleted ?? props.onClose)();
  };
  const transport: EmbeddedAuthFormProps['transport'] = {
    start: async ({ email, locale: language, turnstileToken, resend }) => {
      setEmailStarted(true);
      await completeGoogleAttempt('cancel', googleChallenge.current);
      return request<Start>(resend ? 'resend' : 'start',
        { ...(resend ? {} : { email }), locale: language, ...(turnstileToken ? { turnstileToken } : {}) }, activeId.current!);
    },
    verify: ({ otp }) => request<Verify>('verify', { otp }, activeId.current!),
    complete: ({ password, name }) => request('complete', { password, ...(name ? { name } : {}) }, activeId.current!),
    password: ({ password, turnstileToken }) => request('password', { password, ...(turnstileToken ? { turnstileToken } : {}) }, activeId.current!),
  };
  if (!props.open) return null;
  return <dialog ref={dialog} className="om-dialog om-embedded-auth" data-theme={theme} data-hosted-login={hostedPopupApi ? true : undefined}
    {...directCaptureAttributes}
    data-challenge-required={configuration?.embeddedEmailEnabled && configuration.turnstile.enabled ? true : undefined} aria-label={t('Welcome to OpenDesign')}
    onPointerDown={event => { pressedBackdrop.current = Boolean(hostedPopupApi) && onBackdrop(event); }}
    onPointerCancel={() => { pressedBackdrop.current = false; }}
    onClick={event => {
      const dismiss = pressedBackdrop.current && onBackdrop(event);
      pressedBackdrop.current = false;
      if (dismiss) close();
    }}
    onCancel={event => { event.preventDefault(); close(); }}
    {...authCaptureAttributes}>
    <div className="om-embedded-auth-layout">
      <Button size="xs" type="button" variant="ghost" className="om-embedded-auth-close" aria-label={t('Close')} icon={<RiCloseLine size={18} />} onClick={close} />
      <div className="om-embedded-auth-form-pane">
        {(!configuration || redirecting) && <div className="om-embedded-auth-heading">
          <h1>{t('Welcome to OpenDesign')}</h1>
        </div>}
        {(redirecting || (!configuration && !failed)) && <div className="om-embedded-auth-loading" role="status">
          <span className="motion-loading-mark" aria-hidden="true" />
          <RiLoader4Line size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>{t('Connecting…')}</span>
        </div>}
        {failed && !redirecting && direct && <div className="om-auth-surface om-auth-failed">
          <Alert variant="error" compact className="w-full">{t('Check your internet connection and try again.')}</Alert>
          <Button size="sm" variant="primary" type="button" onClick={() => restart(savedEmail)}>{t('Retry')}</Button>
          <Button size="sm" variant="ghost" type="button" onClick={direct.fallback}>{t('Go to sign-in page')}</Button>
        </div>}
        {failed && !redirecting && !direct && <div className="om-auth-surface om-auth-failed">
          <Alert variant="error" compact className="w-full">{t('Sign-in failed. Please try again or choose another sign-in method.')}</Alert>
          <Button size="sm" variant="primary" type="button" onClick={hosted}>{t('Continue on OpenDesign')}</Button>
        </div>}
        {configuration && !redirecting && <EmbeddedAuthForm key={emailExpired ? 'expired' : attemptVersion}
          expired={emailExpired} providerFailed={providerFailed} initialEmail={savedEmail} locale={locale} providers={{
          ...configuration,
          // Match hosted provider order without hiding or inventing configured methods.
          providers: (['google', 'github', 'apple', 'email'] as const).filter(provider =>
            configuration.providers.includes(provider) && (provider !== 'email' || configuration.embeddedEmailEnabled)),
        }} transport={direct?.transport ?? transport}
          theme={theme} compact={!showcaseVisible}
          onAuthenticated={direct?.finish ?? authenticated}
          onEmailFailure={automatic ? retryPassword => {
            if (retryPassword) passwordRefused.current = true;
            else cancelInteraction();
          } : undefined}
          onPasswordAccepted={() => { passwordRefused.current = false; }}
          onEmailStart={direct ? address => {
            setProviderFailed(false);
            if (openingProviderStarted.current) cancelInteraction();
            if (props.onOfferContinue || isResumableAuthAction(props)) {
              if (interactionOwner.current === 'guest') interactionOwner.current = direct.signal;
              else if (savedEmail.toLowerCase() !== address.toLowerCase()) cancelInteraction();
              if (props.onOfferContinue) cancelAuthPendingIntent();
            }
            setSavedEmail(address);
            reportPrimaryClick();
          } : undefined}
          onProvider={direct ? async provider => {
            if (providerBusy.current) return;
            providerBusy.current = true;
            setProviderFailed(false);
            // A provider may sever its opener while the same login is still in progress.
            // Retire the opening click only when the user actually starts another attempt.
            if (openingProviderStarted.current || interactionOwner.current !== 'guest') cancelInteraction();
            openingProviderStarted.current = Boolean(props.onOfferContinue || automatic);
            reportPrimaryClick();
            setRedirecting(true);
            await direct.popup(provider);
            // A disconnected popup may still complete. Only a settled attempt leaves a manual retry.
            if (automatic && !direct.signal.aborted) setManualSubmit(true);
          } : hosted}
          onHostedRecovery={direct?.fallback ?? hosted}
          hostedRecoveryNotice={automatic && (manualSubmit || emailExpired) ? t('Submit manually after you sign in.')
            : automatic && props.resumeNotice === 'message' ? t('Message saved. It will be sent automatically after you sign in.')
            : automatic && props.resumeNotice === 'generation' ? t('Draft saved. Generation will start automatically after you sign in.')
            : !configuration.embeddedEmailEnabled && configuration.providers.includes('email') ? t('Email sign-in continues on OpenDesign.') : undefined}
          onRestart={restart}
          termsUrl="https://open-design.ai/terms" privacyUrl="https://open-design.ai/privacy"
          hideGoogleFallback={googleReady && !googleError && !emailStarted}
          renderGoogle={!emailStarted && supportsFedCM && <>
            {!googleError && <div className="om-embedded-auth-google" ref={setGoogleNode} />}
            {googleReady && !googleError && <p className="sr-only">{t('Google may open an account selection or provider window.')}</p>}
            {googleError && <Alert variant="error" compact className="w-full">{t('Sign-in failed. Please try again or choose another sign-in method.')}</Alert>}
          </>} />}
        {configuration?.providers.includes('google') && googleNode && supportsFedCM && !googleError && !emailStarted && !redirecting && <MotionGoogleOneTap
          account={account} accountError={accountError} bfBannerVisible={false} stayOnPage explicitButton={googleNode}
          onChallengeReady={challengeId => { googleChallenge.current = challengeId; }} onButtonReady={() => setGoogleReady(true)}
          refreshAccount={async () => {}} onSuccess={async () => { try { await authenticated({ viaGoogle: true }); } catch { setGoogleError(true); } }}
          onError={() => setGoogleError(true)} locale={locale} />}
      </div>
      {showcaseVisible && <div className="om-embedded-auth-showcase">
        <SignInShowcase />
      </div>}
    </div>
  </dialog>;
}
