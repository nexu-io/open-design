import { useCallback, useEffect, useRef, useState } from 'react';
import { getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, subscribePrivateSwrIdentity, verifiedPrivateScope } from './swrCache';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { WORKSPACE_LOCATION_CHANGED } from '../utils/workspaceHistory';
import { navigateToHostedLogin } from './accountLogin';
import { buildLoginUrl } from './AccountSettings';
import * as tracking from './pageTracking';
import { reportAuthReturnVerified } from './authReturnMonitoring';
import {
  AUTH_PENDING_DRAFT_CHANGED_EVENT,
  AUTH_RECOVERY_EVENT,
  PENDING_DRAFT_TTL_MS,
  beginGuestRecoveryLogin,
  capturePendingDraft,
  clearAuthPendingDraft,
  clearAuthReturnExpectation,
  consumeAuthCancelledFromUrl,
  currentReturnToPath,
  hadAuthenticatedSession,
  hasPreservedUnsavedDraft,
  isHomeBriefDraftAction,
  matchesAuthReturnPath,
  pendingRecoveryOwner,
  readAuthPendingDraft,
  restoreHomeDraftIfMissing,
  saveAuthPendingDraft,
  verifyPendingAuthReturn,
  type AuthPendingDraft,
  type AuthRecoveryDetail,
} from './authRecoveryStore';
import { publicUrl } from '../utils/publicBase';
import { RiHistoryLine, RiLockLine, RiWifiOffLine } from 'open-design-ui/icons';

export * from './authRecoveryStore';

export interface AuthRecoveryNoticeProps {
  readonly signedIn?: boolean;
  readonly opening?: { draft: AuthPendingDraft; epoch: number } | null;
  readonly onDismissOpening?: () => void;
  readonly accountRetryVisible?: boolean;
  readonly onRetry?: () => void;
  readonly onResumePendingDraft?: (draft: AuthPendingDraft) => Promise<boolean> | boolean;
  readonly onLoginNavigate?: (url: string) => void;
}

/**
 * Global non-destructive auth recovery bar (A01 / A03 / A09):
 * - On `401 auth_required`: distinguishes first-time guest sign-in from real session
 *   expiration, only mentions preserved unsaved drafts when one actually exists, and
 *   never reports a failed action as saved if the user cancels.
 * - On `503 auth_unavailable`: preserves session and drafts without forcing sign-in,
 *   offering a retry action instead.
 * - After returning from login with a preserved pending draft: lets the user resume once
 *   using the exact saved idempotency key so at most one project is created.
 */
function isBackForwardNavigation(): boolean {
  try {
    const entries = performance?.getEntriesByType?.('navigation') as PerformanceNavigationTiming[] | undefined;
    return entries?.[0]?.type === 'back_forward';
  } catch {
    // fail-open: navigation timing is optional in restricted browsing contexts
    return false;
  }
}

function isBannerSessionExpired(recovery: AuthRecoveryDetail | null): boolean {
  if (!recovery) return true;
  return recovery.sessionExpired !== undefined
    ? recovery.sessionExpired
    : /session expired|revoked/i.test(recovery.message) || hadAuthenticatedSession();
}

export function AuthRecoveryNotice({
  signedIn = true,
  opening,
  onDismissOpening,
  accountRetryVisible,
  onRetry,
  onResumePendingDraft,
  onLoginNavigate,
}: AuthRecoveryNoticeProps) {
  const { t } = useI18n();
  // The editor and its notice remount when the current request expires the session.
  const [recovery, setRecovery] = useState<AuthRecoveryDetail | null>(() =>
    !getPrivateSwrIdentity() && pendingRecoveryOwner()
      ? { kind: 'auth_required', status: 401, message: 'Session expired', sessionExpired: true, hasDraft: true }
      : null);
  const [storedDraft, setPendingDraft] = useState<AuthPendingDraft | null>(() => {
    const draft = readAuthPendingDraft();
    restoreHomeDraftIfMissing(draft);
    return draft;
  });
  const pendingDraft = recovery ? storedDraft : opening?.draft ?? storedDraft;
  useEffect(() => {
    const draft = opening?.draft ?? storedDraft;
    if (!draft || draft.autoResume) return;
    // Re-read storage so an old timer cannot discard a replacement draft.
    const expire = opening ? onDismissOpening : () => setPendingDraft(readAuthPendingDraft());
    if (!expire) return;
    const remaining = draft.savedAt + PENDING_DRAFT_TTL_MS - Date.now();
    if (remaining <= 0) return expire();
    const timer = window.setTimeout(expire, remaining);
    return () => window.clearTimeout(timer);
  }, [opening, storedDraft, onDismissOpening]);
  const submitting = useRef(false);
  const [resuming, setResuming] = useState(false);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted || (!signedIn && isBackForwardNavigation())) {
        clearAuthReturnExpectation();
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [signedIn]);

  useEffect(() => {
    if (consumeAuthCancelledFromUrl()) {
      tracking.reportSettingsClick('account', 'cancel_sign_in');
      setRecovery(null);
      setPendingDraft(readAuthPendingDraft());
      return;
    }
    if (!signedIn) {
      // Returning via browser Back/Forward reload after cancelling hosted login
      // (when Studio HTML is no-cache and pageshow.persisted is false) must clear
      // the stale full-page expectation so a later inline sign-in does not misreport it.
      if (isBackForwardNavigation()) clearAuthReturnExpectation();
      return;
    }
    const verification = verifyPendingAuthReturn();
    if (verification) {
      reportAuthReturnVerified(verification);
    }
  }, [signedIn]);

  useEffect(() => {
    const onRecovery = (event: Event) => {
      const detail = (event as CustomEvent<AuthRecoveryDetail>).detail;
      if (!detail) return;
      setRecovery(detail);
      if (detail.draft) {
        setPendingDraft(detail.draft);
      }
    };
    const onAccountChanged = () => {
      setRecovery(null);
      const draft = readAuthPendingDraft();
      restoreHomeDraftIfMissing(draft);
      setPendingDraft(draft);
    };
    const onLocationChanged = () => {
      setRecovery(null);
      setPendingDraft(readAuthPendingDraft());
    };
    const onPendingDraftChanged = () => {
      const draft = readAuthPendingDraft();
      restoreHomeDraftIfMissing(draft);
      setPendingDraft(draft);
    };
    const unsubscribe = subscribePrivateSwrIdentity(() => {
      if (verifiedPrivateScope()) onAccountChanged();
    });
    window.addEventListener(AUTH_RECOVERY_EVENT, onRecovery);
    window.addEventListener('motion:account-changed', onAccountChanged);
    window.addEventListener(AUTH_PENDING_DRAFT_CHANGED_EVENT, onPendingDraftChanged);
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
    window.addEventListener('popstate', onLocationChanged);
    return () => {
      unsubscribe();
      window.removeEventListener(AUTH_RECOVERY_EVENT, onRecovery);
      window.removeEventListener('motion:account-changed', onAccountChanged);
      window.removeEventListener(AUTH_PENDING_DRAFT_CHANGED_EVENT, onPendingDraftChanged);
      window.removeEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
      window.removeEventListener('popstate', onLocationChanged);
    };
  }, []);

  const handleSignIn = useCallback(() => {
    const targetReturnTo = recovery?.returnTo ?? pendingDraft?.returnTo ?? currentReturnToPath();
    if (!beginGuestRecoveryLogin() && !pendingRecoveryOwner() && !readAuthPendingDraft() && hasPreservedUnsavedDraft(recovery, pendingDraft)) {
      saveAuthPendingDraft({
        action: pendingDraft?.action ?? 'save_edit',
        returnTo: targetReturnTo,
        templateId: pendingDraft?.templateId,
        instruction: pendingDraft?.instruction,
        projectId: pendingDraft?.projectId,
      });
    }
    const url = buildLoginUrl(targetReturnTo, tracking.reportSignInClick('session_expired_401', 'banner'));
    const expired = isBannerSessionExpired(recovery);
    void navigateToHostedLogin(url, {
      returnTo: targetReturnTo,
      entryType: expired ? 'session_expired' : pendingDraft?.action ? undefined : 'header_signin',
      action: pendingDraft?.action,
      onNavigate: onLoginNavigate,
    });
  }, [recovery, pendingDraft, onLoginNavigate]);

  const handleDismiss = useCallback(() => {
    // Cancelling re-login closes the prompt while keeping local drafts preserved
    // and never marking the blocked operation as succeeded.
    setRecovery(null);
  }, []);

  const handleRetry = useCallback(() => {
    setRecovery(null);
    onRetry?.();
  }, [onRetry]);

  const handleResumeDraft = useCallback(async () => {
    if (!pendingDraft || submitting.current || !matchesAuthReturnPath(pendingDraft.returnTo)) return;
    const current = opening ? () => isCurrentPrivateStorageEpoch(opening.epoch) : capturePendingDraft(pendingDraft.idempotencyKey);
    const dismissStaleDraft = () => setPendingDraft(draft => draft === pendingDraft ? null : draft);
    // Background timers can run late. Check the deadline again before any write.
    if (!current() || Date.now() >= pendingDraft.savedAt + PENDING_DRAFT_TTL_MS) {
      return opening ? onDismissOpening?.() : dismissStaleDraft();
    }
    submitting.current = true;
    setResuming(true);
    try {
      const ok = onResumePendingDraft ? await onResumePendingDraft(pendingDraft) : true;
      if (!current()) return dismissStaleDraft();
      if (ok && opening) onDismissOpening?.();
      else if (ok) {
        clearAuthPendingDraft();
        setPendingDraft(null);
      }
    } finally {
      submitting.current = false;
      setResuming(false);
    }
  }, [pendingDraft, opening, onDismissOpening, onResumePendingDraft]);

  const handleDiscardDraft = useCallback(() => {
    if (opening) return onDismissOpening?.();
    if (pendingDraft && readAuthPendingDraft()?.idempotencyKey === pendingDraft.idempotencyKey) clearAuthPendingDraft();
    setPendingDraft(null);
  }, [pendingDraft, opening, onDismissOpening]);

  // The composer can retry the account read directly without restarting the workspace.
  if (accountRetryVisible && recovery?.accountSummary && recovery.kind === 'auth_unavailable') {
    setRecovery(null);
    return null;
  }
  if (recovery) {
    const isUnavailable = recovery.kind === 'auth_unavailable';
    const isSessionExpired = isBannerSessionExpired(recovery);
    const hasDraft = hasPreservedUnsavedDraft(recovery, pendingDraft);
    const noticeMessage = isUnavailable
      ? t('Temporarily unable to verify your login status. Your session and drafts are preserved — please retry shortly.')
      : isSessionExpired
        ? hasDraft
          ? t('Your session has expired. Your unsaved draft is preserved — sign in again to continue.')
          : t('Your session has expired. Sign in again to continue.')
        : hasDraft
          ? t('Sign in with OpenDesign to continue. Your unsaved input is preserved.')
          : t('Sign in with OpenDesign to continue.');
    const signInLabel = isSessionExpired ? t('Sign in again') : t('Sign in with OpenDesign');
    return (
      <div
        className="om-auth-recovery-banner"
        role="alert"
        data-kind={recovery.kind}
        data-auth-state={isUnavailable ? 'unavailable' : isSessionExpired ? 'expired' : 'guest'}
      >
        <div className="om-auth-recovery-lead">
          <span className="om-auth-recovery-badge" aria-hidden="true">
            {isUnavailable ? <RiWifiOffLine size={12} /> : <RiLockLine size={12} />}
          </span>
          <span className="om-auth-recovery-message">{noticeMessage}</span>
        </div>
        <div className="om-auth-recovery-actions">
          {isUnavailable ? (
            <Button size="sm" variant="ghost" className="om-button om-auth-recovery-primary h-auto" data-primary onClick={handleRetry}>
              {t('Retry')}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="om-button om-auth-recovery-primary h-auto" data-primary onClick={handleSignIn}>
              {signInLabel}
            </Button>
          )}
          <Button size="sm" variant="ghost" className="om-button om-auth-recovery-dismiss h-auto" onClick={handleDismiss}>
            {t('Cancel')}
          </Button>
        </div>
      </div>
    );
  }

  const canManuallyResume = Boolean(
    pendingDraft && !isHomeBriefDraftAction(pendingDraft.action) && matchesAuthReturnPath(pendingDraft.returnTo) &&
      (pendingDraft.templateId ||
        pendingDraft.instruction ||
        pendingDraft.action === 'create_project' ||
        pendingDraft.action === 'create_artifact' ||
        pendingDraft.action === 'open_editor'),
  );
  if (signedIn && pendingDraft && !pendingDraft.autoResume && onResumePendingDraft && canManuallyResume) {
    return (
      <div
        className="om-auth-recovery-banner"
        role="status"
        data-kind="pending_draft"
      >
        <div className="om-auth-recovery-lead">
          <span className="om-auth-recovery-badge" aria-hidden="true">
            <RiHistoryLine size={12} />
          </span>
          <span className="om-auth-recovery-message">{t('Your saved input is ready to resume after signing in.')}</span>
        </div>
        <div className="om-auth-recovery-actions">
          <Button size="sm" variant="ghost" className="om-button om-auth-recovery-primary h-auto" data-primary disabled={resuming} onClick={() => void handleResumeDraft()}>
            {t(resuming ? 'Resuming…' : 'Continue')}
          </Button>
          <Button size="sm" variant="ghost" className="om-button om-auth-recovery-dismiss h-auto" disabled={resuming} onClick={handleDiscardDraft}>
            {t('Dismiss')}
          </Button>
        </div>
      </div>
    );
  }

  return null;
}
