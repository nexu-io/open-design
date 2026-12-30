import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import qrcode from 'qrcode-generator';
import type {
  ChannelAccessPolicy,
  ChannelSummary,
  FeishuRegistrationBeginResult,
  FeishuRegistrationDomain,
  FeishuRegistrationPollResult,
} from '../../../../shared/channels';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { gatewayRequest } from '../gatewayClient';
import {
  isPrivateAccountSignOutDispatch,
  subscribePrivateAccountChanged,
  subscribePrivateSwrIdentity,
} from '../swrCache';
import { trackV2ElementClicked } from '../trackingV2';
import { ChannelErrorAlert } from './ChannelErrorAlert';
import {
  extractChannelErrorMeta,
  isChannelAuthRequiredError,
  startChannelSignIn,
  type ChannelErrorMeta,
} from './channelSettingsConfig';
import { FeishuVisibilityPopover } from './FeishuVisibilityPopover';

export type ChannelTrackingContext = {
  page: 'chat' | 'settings';
  scene: 'odi' | 'channels';
  studio: 'odi' | 'none';
};

const DEFAULT_CHANNEL_TRACKING_CONTEXT: ChannelTrackingContext = {
  page: 'settings',
  scene: 'channels',
  studio: 'none',
};

export type FeishuQuickConnectCardProps = {
  domain: FeishuRegistrationDomain;
  onDomainChange: (domain: FeishuRegistrationDomain) => void;
  accessPolicy: ChannelAccessPolicy;
  groupRequireMention: boolean;
  allowWebDeploy: boolean;
  authRequired?: boolean;
  onSignIn?: () => void;
  onAuthRequired?: () => void;
  onPendingChange?: (pending: boolean) => void;
  onConnected: (channel: ChannelSummary, autoBoundOwner: boolean) => void;
  trackingContext?: ChannelTrackingContext;
};

type QuickConnectPhase = 'idle' | 'starting' | 'pending' | 'expired' | 'denied' | 'auth-required' | 'error';

function buildQrDataUrl(url: string): string | null {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    // Omit margin so qrcode-generator uses its default cellSize * 4 (4-module ISO 18004 quiet zone).
    return qr.createDataURL(6);
  } catch {
    // fail-open: desktop open button still works if QR rendering fails.
    return null;
  }
}

const MAX_TRANSIENT_POLL_ERRORS = 3;

export function FeishuQuickConnectCard({
  domain,
  onPendingChange,
  onDomainChange,
  accessPolicy,
  groupRequireMention,
  allowWebDeploy,
  authRequired = false,
  onSignIn,
  onAuthRequired,
  onConnected,
  trackingContext = DEFAULT_CHANNEL_TRACKING_CONTEXT,
}: FeishuQuickConnectCardProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<QuickConnectPhase>('idle');
  const locked = phase === 'starting' || phase === 'pending';
  useEffect(() => { onPendingChange?.(locked); }, [locked, onPendingChange]);
  const [session, setSession] = useState<FeishuRegistrationBeginResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorMeta, setErrorMeta] = useState<ChannelErrorMeta | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const transientErrorsRef = useRef(0);
  const mountedRef = useRef(true);
  const prevAuthRequiredRef = useRef(authRequired);
  const phaseRef = useRef<QuickConnectPhase>(phase);
  phaseRef.current = phase;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  const triggerSignIn = useCallback(() => {
    if (!onSignIn) {
      const hookId = trackingContext.studio === 'odi' ? 'odi_signin' : 'channels_signin';
      trackV2ElementClicked(
        {
          page: trackingContext.page,
          scene: trackingContext.scene,
          area: 'channels_setup',
          element: 'sign_in',
          hook_id: hookId,
        },
        { studio: trackingContext.studio, workType: 'none' },
      );
      startChannelSignIn(undefined, { hookId, studio: trackingContext.studio });
      return;
    }
    startChannelSignIn(onSignIn);
  }, [onSignIn, trackingContext]);

  const enterAuthRequired = useCallback(() => {
    stopPolling();
    transientErrorsRef.current = 0;
    setSession(null);
    setErrorMessage(null);
    setErrorMeta(null);
    setPhase('auth-required');
    onAuthRequired?.();
  }, [onAuthRequired, stopPolling]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    if (authRequired) {
      stopPolling();
      setSession(null);
      setErrorMessage(null);
      setPhase('auth-required');
    } else if (prevAuthRequiredRef.current) {
      setErrorMessage(null);
      setPhase((prev) => (prev === 'auth-required' ? 'idle' : prev));
    }
    prevAuthRequiredRef.current = authRequired;
  }, [authRequired, stopPolling]);

  useEffect(() => {
    const handleAccountOrWorkspaceSwitch = () => {
      if (!mountedRef.current) return;
      if (isPrivateAccountSignOutDispatch()) {
        stopPolling();
        setSession(null);
        setErrorMessage(null);
        setErrorMeta(null);
        setPhase('auth-required');
        return;
      }
      // Always abort any active QR registration started under a previous account/workspace.
      if (phaseRef.current === 'starting' || phaseRef.current === 'pending' || phaseRef.current === 'error') {
        stopPolling();
        setSession(null);
        setErrorMessage(null);
        setErrorMeta(null);
        setPhase(authRequired ? 'auth-required' : 'idle');
        return;
      }
      if (!authRequired) {
        setErrorMessage(null);
        setErrorMeta(null);
        setPhase((prev) => (prev === 'auth-required' ? 'idle' : prev));
      }
    };
    const unsubAccount = subscribePrivateAccountChanged(handleAccountOrWorkspaceSwitch);
    const unsubIdentity = subscribePrivateSwrIdentity(handleAccountOrWorkspaceSwitch);
    return () => {
      unsubAccount();
      unsubIdentity();
    };
  }, [authRequired, stopPolling]);

  const schedulePoll = useCallback((registrationId: string, delaySec: number) => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    const controller = new AbortController();
    abortRef.current = controller;

    pollTimerRef.current = setTimeout(() => {
      pollTimerRef.current = null;
      if (!mountedRef.current || controller.signal.aborted) return;
      if (typeof document !== 'undefined' && document.hidden) {
        const handleVisibility = () => {
          if (typeof document !== 'undefined' && !document.hidden) {
            document.removeEventListener('visibilitychange', handleVisibility);
            if (mountedRef.current && !controller.signal.aborted) {
              schedulePoll(registrationId, 1);
            }
          }
        };
        document.addEventListener('visibilitychange', handleVisibility);
        controller.signal.addEventListener(
          'abort',
          () => document.removeEventListener('visibilitychange', handleVisibility),
          { once: true },
        );
        return;
      }

      void gatewayRequest<FeishuRegistrationPollResult>(
        `channels/feishu/registration/${encodeURIComponent(registrationId)}/poll`,
        'POST',
        {},
        { signal: controller.signal, suppressAuthRecovery: true },
      )
        .then((res) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          transientErrorsRef.current = 0;
          if (res.status === 'completed' && res.channel) {
            stopPolling();
            setPhase('idle');
            setSession(null);
            onConnectedRef.current(res.channel, Boolean(res.autoBoundOwner));
            return;
          }
          if (res.status === 'expired') {
            stopPolling();
            setPhase('expired');
            return;
          }
          if (res.status === 'denied') {
            stopPolling();
            setErrorMessage(res.error || null);
            setPhase('denied');
            return;
          }
          const nextDelay = Math.max(2, Math.min(30, res.intervalSeconds ?? delaySec));
          schedulePoll(registrationId, nextDelay);
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || controller.signal.aborted) return;
          if (isChannelAuthRequiredError(err)) {
            enterAuthRequired();
            return;
          }
          const status = (err as { status?: number })?.status;
          if (status === 404) {
            stopPolling();
            setPhase('expired');
            return;
          }
          // Tolerate brief transient network/5xx blips so an active QR code stays scannable while user confirms on phone.
          const isTransient = status === undefined || status >= 500 || status === 429;
          if (isTransient && transientErrorsRef.current < MAX_TRANSIENT_POLL_ERRORS) {
            transientErrorsRef.current += 1;
            const retryDelay = Math.min(30, Math.max(delaySec, 3) * (transientErrorsRef.current + 1));
            schedulePoll(registrationId, retryDelay);
            return;
          }
          stopPolling();
          setErrorMeta(extractChannelErrorMeta(err));
          setErrorMessage(
            err instanceof Error
              ? err.message
              : domain === 'lark'
                ? t('Could not check Lark authorization status.')
                : t('Could not check Feishu authorization status.'),
          );
          setPhase('error');
        });
    }, Math.max(200, delaySec * 1000));
  }, [domain, enterAuthRequired, stopPolling, t]);

  const handleStart = useCallback(async () => {
    if (authRequired) {
      enterAuthRequired();
      triggerSignIn();
      return;
    }
    trackV2ElementClicked(
      {
        page: trackingContext.page,
        scene: trackingContext.scene,
        area: 'channels_setup',
        element: 'channel_connect_cta',
        option_value: 'feishu',
      },
      { studio: trackingContext.studio, workType: 'none' },
    );
    stopPolling();
    transientErrorsRef.current = 0;
    setPhase('starting');
    setErrorMessage(null);
    setErrorMeta(null);
    setSession(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const begun = await gatewayRequest<FeishuRegistrationBeginResult>(
        'channels/feishu/registration/begin',
        'POST',
        {
          domain,
          accessPolicy,
          groupRequireMention,
          allowWebDeploy,
        },
        { signal: controller.signal, suppressAuthRecovery: true },
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setSession(begun);
      setPhase('pending');
      schedulePoll(begun.registrationId, begun.intervalSeconds || 5);
    } catch (err: unknown) {
      if (!mountedRef.current || controller.signal.aborted) return;
      if (isChannelAuthRequiredError(err)) {
        enterAuthRequired();
        return;
      }
      setErrorMessage(
        err instanceof Error
          ? err.message
          : domain === 'lark'
            ? t('Could not start Lark 1-click connect.')
            : t('Could not start Feishu 1-click connect.'),
      );
      setPhase('error');
    }
  }, [accessPolicy, allowWebDeploy, authRequired, domain, enterAuthRequired, groupRequireMention, schedulePoll, stopPolling, t, trackingContext, triggerSignIn]);

  const handleSelectDomain = (nextDomain: FeishuRegistrationDomain) => {
    if (nextDomain === domain) return;
    stopPolling();
    setSession(null);
    setErrorMessage(null);
    setPhase((prev) => (prev === 'auth-required' || authRequired ? 'auth-required' : 'idle'));
    onDomainChange(nextDomain);
  };

  const qrDataUrl = useMemo(
    () => (session?.verificationUrl ? buildQrDataUrl(session.verificationUrl) : null),
    [session?.verificationUrl],
  );

  const isLark = domain === 'lark';
  const needsSignIn = authRequired || phase === 'auth-required';
  const effectivePhase: QuickConnectPhase = needsSignIn ? 'auth-required' : phase;

  return (
    <div className="om-channel-quick-connect" data-phase={effectivePhase} data-domain={domain}>
      <div className="om-channel-quick-head">
        <div className="om-channel-quick-title-row">
          <strong>{t('Auto-create a personal bot')}</strong>
          <FeishuVisibilityPopover domain={domain} triggerLabel={t('Visible to you only')} />
        </div>
        <div className="om-segmented om-channel-region-segmented" role="group" aria-label={t('Service region')}>
          <Button
            variant="plain"
            type="button"
            className="om-nav-item"
            aria-pressed={!isLark}
            disabled={locked}
            onClick={() => handleSelectDomain('feishu')}
          >
            {t('Feishu (China)')}
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-nav-item"
            aria-pressed={isLark}
            disabled={locked}
            onClick={() => handleSelectDomain('lark')}
          >
            {t('Lark (International)')}
          </Button>
        </div>
      </div>

      {needsSignIn && (
        <div className="om-channel-feedback" role="status" data-tone="warning" data-auth-required="true">
          <RemixIcon name="lock-line" size={15} />
          <div className="om-channel-quick-error-body">
            <p>{t('Sign in to configure messaging channels.')}</p>
            <Button
              variant="plain"
              type="button"
              className="om-channels-primary-btn"
              onClick={triggerSignIn}
            >
              <RemixIcon name="login-box-line" size={14} />
              <span>{t('Sign in with OpenDesign')}</span>
            </Button>
          </div>
        </div>
      )}

      {!needsSignIn && phase === 'idle' && (
        <div className="om-channel-quick-cta-row">
          <Button
            variant="ghost"
            type="button"
            className="om-button"
            data-primary=""
            onClick={() => void handleStart()}
          >
            <RemixIcon name="flashlight-line" size={14} />
            <span>{isLark ? t('Connect with Lark') : t('Connect with Feishu')}</span>
          </Button>
        </div>
      )}

      {!needsSignIn && phase === 'starting' && (
        <div className="om-channel-quick-status" role="status">
          <RemixIcon name="loader-4-line" size={15} className="om-channel-spin" />
          <span>{t('Generating QR code…')}</span>
        </div>
      )}

      {!needsSignIn && phase === 'pending' && session && (
        <div className="om-channel-quick-qr-panel">
          {qrDataUrl && (
            <div className="om-channel-qr-box">
              <img
                src={qrDataUrl}
                alt={isLark ? t('Lark authorization QR code') : t('Feishu authorization QR code')}
                className="om-channel-qr-img"
              />
            </div>
          )}
          <div className="om-channel-quick-qr-actions">
            <div className="om-channel-quick-qr-buttons">
              <a
                href={session.verificationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="om-button om-channel-link-btn"
                data-primary=""
              >
                <RemixIcon name="external-link-line" size={14} />
                <span>{isLark ? t('Open in Lark') : t('Open in Feishu')}</span>
              </a>
              <Button
                variant="ghost"
                type="button"
                className="om-button"
                onClick={() => void handleStart()}
              >
                <RemixIcon name="refresh-line" size={14} />
                <span>{t('Refresh QR code')}</span>
              </Button>
            </div>
            <div className="om-channel-quick-status" role="status">
              <RemixIcon name="loader-4-line" size={14} className="om-channel-spin" />
              <span>{t('Scan QR or open above to confirm…')}</span>
            </div>
            {session.userCode && (
              <p className="om-channel-quick-code">
                {t('Confirmation code')}: <code>{session.userCode}</code>
              </p>
            )}
          </div>
        </div>
      )}

      {!needsSignIn && (phase === 'expired' || phase === 'denied' || phase === 'error') && (
        errorMeta?.code === 'CHANNEL_BOT_ALREADY_BOUND' && phase === 'error' ? (
          <div className="om-channel-quick-error-body">
            <ChannelErrorAlert
              platform="feishu"
              rawMessage={errorMessage}
              code={errorMeta.code}
              httpStatus={errorMeta.httpStatus}
              workspaceName={errorMeta.workspaceName}
              sameWorkspace={errorMeta.sameWorkspace}
              compact
            />
            <Button
              variant="ghost"
              type="button"
              className="om-button"
              onClick={() => void handleStart()}
            >
              <RemixIcon name="refresh-line" size={14} />
              <span>{t('Try again')}</span>
            </Button>
          </div>
        ) : (
          <div className="om-channel-feedback" role="alert" data-tone="error">
            <RemixIcon name="error-warning-line" size={15} />
            <div className="om-channel-quick-error-body">
              <p>
                {phase === 'expired'
                  ? t('QR code expired. Refresh to try again.')
                  : phase === 'denied'
                    ? (errorMessage || t('Authorization cancelled.'))
                    : (errorMessage || (isLark ? t('Could not complete Lark 1-click connect.') : t('Could not complete Feishu 1-click connect.')))}
              </p>
              <Button
                variant="ghost"
                type="button"
                className="om-button"
                onClick={() => void handleStart()}
              >
                <RemixIcon name="refresh-line" size={14} />
                <span>{t('Try again')}</span>
              </Button>
            </div>
          </div>
        )
      )}
    </div>
  );
}
