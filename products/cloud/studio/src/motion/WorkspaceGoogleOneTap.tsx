import { buildLoginUrl, getHostedAccountState, useAccountSummary } from './AccountSettings';
import { navigateToHostedLogin } from './accountLogin';
import { clearAuthReturnExpectation } from './authRecoveryStore';
import { useRef, useCallback } from 'react';
import { useI18n } from '../i18n/I18n';
import { MotionGoogleOneTap, type RegisteredLoginErrorCode } from './googleOneTap';
import { reportSignInClick } from './pageTracking';
import { useToast } from '../hooks/useToast';

export function WorkspaceGoogleOneTap({
  bfBannerVisible,
  hostChrome,
  showToast,
  dismissToast,
  onPromptSettled,
  navigateToLogin,
  stayOnPage,
}: {
  bfBannerVisible: boolean;
  hostChrome: boolean;
  showToast: ReturnType<typeof useToast>['showToast'];
  dismissToast: ReturnType<typeof useToast>['dismissToast'];
  onPromptSettled?: (settled: boolean) => void;
  navigateToLogin?: (url: string) => void;
  stayOnPage?: boolean | (() => boolean);
}) {
  const { locale, t } = useI18n();
  const { account, error, refresh } = useAccountSummary();
  const oneTapErrorToastIdRef = useRef<number | null>(null);
  const handleOneTapError = useCallback(
    (_errorMessage: string, errorCode?: RegisteredLoginErrorCode) => {
      if (oneTapErrorToastIdRef.current !== null) {
        dismissToast(oneTapErrorToastIdRef.current);
        oneTapErrorToastIdRef.current = null;
      }
      const displayMessage =
        errorCode === 'ACCOUNT_BANNED'
          ? t('Account temporarily suspended. We detected abnormal payment risk on this account and have temporarily suspended account access. If you believe this is a mistake, please contact support@open-design.ai and we will help investigate.')
          : errorCode === 'ACCOUNT_FROZEN'
            ? t('This account is frozen or scheduled for deletion.')
            : errorCode === 'LINK_CONFIRM_REQUIRED'
              ? t('An account with this email already exists. Sign in with your existing method to verify and link your account.')
              : errorCode === 'EMAIL_DOMAIN_BLOCKED'
                ? t('This email domain is not eligible for quick sign-in. Please sign in with another method.')
                : t('Sign-in failed. Please try again or choose another sign-in method.');
      oneTapErrorToastIdRef.current = showToast(
        displayMessage,
        'error',
        'feedback',
        {
          key: 'onetap-go-login',
          label: t('Go to sign in'),
          onClick: () => {
            const loginUrl = buildLoginUrl(undefined, reportSignInClick('onetap_prompt', 'onetap_prompt'));
            void navigateToHostedLogin(loginUrl, { hookId: 'onetap_prompt', onNavigate: navigateToLogin });
          },
        },
      );
    },
    [dismissToast, showToast, t, navigateToLogin],
  );
  const handleOneTapSuccess = useCallback(() => {
    clearAuthReturnExpectation();
    if (oneTapErrorToastIdRef.current !== null) {
      dismissToast(oneTapErrorToastIdRef.current);
      oneTapErrorToastIdRef.current = null;
    }
  }, [dismissToast]);
  return (
    <MotionGoogleOneTap
      account={account}
      readAccountState={getHostedAccountState}
      accountError={error}
      bfBannerVisible={bfBannerVisible}
      hostChrome={hostChrome}
      stayOnPage={stayOnPage}
      onPromptSettled={onPromptSettled}
      refreshAccount={() => refresh(true)}
      onError={handleOneTapError}
      onSuccess={handleOneTapSuccess}
      locale={locale}
    />
  );
}
