import { useEffect, useRef, useState } from 'react';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { normalizeHookId } from '../../../../tracking/v2/contract.ts';
import { trackV2ElementClicked, trackV2ElementViewed } from '../../motion/trackingV2';
import type { EntitlementHookId } from '../../../../tracking/events.ts';
import { useI18n } from '../../i18n/I18n';
import { useAccountSummary } from '../../motion/AccountSettings';
import { notifyAccountChanged, useAccountLifetime } from '../../gameHostBoundary/account';
import { gatewayRequest } from '../../motion/gatewayClient';
import { publishAccountAttribution, reportEntitlementGateClick, reportEntitlementGateView } from '../../motion/pageTracking';
import { newTrackingId, send } from '../../motion/reporting';
import { notifyProvidersChanged } from '../../motion/useProviderDirectory';
import { gamePublishActions } from './gamePublishStore';

type Notify = (message: string, tone?: 'info' | 'error') => void;

/**
 * Shared sign-in flow for publishing an OpenDesign play link from the publish panel,
 * conversation failure card, or Telegram LinkStep. Auto-publishes the link once sign-in finishes.
 */
export function useOpenDesignPublishSignIn(
  artifactId: string,
  onNotify?: Notify,
  hookId: EntitlementHookId = 'game_publish_panel_signin',
  surfaceVisible = true,
) {
  const { t } = useI18n();
  const { account, setAccount } = useAccountSummary();
  const lifetime = useAccountLifetime();
  const [signingIn, setSigningIn] = useState(false);
  const pendingPublishRef = useRef(false);
  const prevStateRef = useRef<AccountSummary['state'] | undefined>(undefined);
  const gateEntryRef = useRef<{ hookId: EntitlementHookId; artifactId: string; entryId: string } | null>(null);

  useEffect(() => {
    if (!lifetime) return;
    const clear = () => { pendingPublishRef.current = false; };
    lifetime.addEventListener('abort', clear);
    return () => {
      lifetime.removeEventListener('abort', clear);
      clear();
    };
  }, [lifetime, artifactId]);

  const signedIn = account?.state === 'signed-in';
  const authorizing = account?.state === 'authorizing';

  useEffect(() => {
    if (!surfaceVisible || signedIn) {
      gateEntryRef.current = null;
      return;
    }
    if (!account || authorizing) return;
    if (gateEntryRef.current?.hookId === hookId && gateEntryRef.current.artifactId === artifactId) return;
    const entryId = newTrackingId();
    gateEntryRef.current = { hookId, artifactId, entryId };
    reportEntitlementGateView('creative_studio', hookId, {
      publish_target: 'game',
      studio_id: 'game',
      entry_id: entryId,
    });
    trackV2ElementViewed({
      page: 'studio', area: 'entitlement_gate', element: 'gate',
      hook_id: normalizeHookId(hookId), entry_id: entryId,
    }, { studio: 'game', workType: 'game', viewKey: entryId });
  }, [surfaceVisible, account, signedIn, authorizing, hookId, artifactId]);

  useEffect(() => {
    if (prevStateRef.current !== 'signed-in' && signedIn && pendingPublishRef.current) {
      pendingPublishRef.current = false;
      notifyProvidersChanged();
      notifyAccountChanged();
      void gamePublishActions.publishLink(artifactId, 'publish', { accountState: account?.state });
    } else if (prevStateRef.current === 'authorizing' && !authorizing && !signedIn) {
      pendingPublishRef.current = false;
    }
    prevStateRef.current = account?.state;
  }, [account?.state, authorizing, signedIn, artifactId]);

  async function startSignIn() {
    const gateEntry = gateEntryRef.current;
    const entryId = gateEntry?.hookId === hookId && gateEntry.artifactId === artifactId ? gateEntry.entryId : newTrackingId();
    trackV2ElementClicked({
      page: 'studio', area: 'entitlement_gate', element: 'sign_in',
      hook_id: normalizeHookId(hookId), entry_id: entryId,
    }, { studio: 'game', workType: 'game' });
    reportEntitlementGateClick('creative_studio', 'start_sign_in', hookId, {
      studio_id: 'game',
      publish_target: 'game',
      entry_id: entryId,
    });
    setSigningIn(true);
    pendingPublishRef.current = true;
    try {
      const next = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
        hookId,
        entryId,
      });
      if (lifetime?.aborted) return;
      setAccount(next);
      notifyAccountChanged();
      send('web_publish_result', {
        publish_target: 'game',
        action: 'sign_in',
        outcome: next.state === 'signed-in' || next.state === 'authorizing' ? 'success' : 'failure',
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(next.state),
        hook_id: hookId,
        entry_id: entryId,
      });
      if (next.state === 'signed-in') {
        pendingPublishRef.current = false;
        void gamePublishActions.publishLink(artifactId, 'publish', { accountState: next.state });
      }
    } catch {
      if (lifetime?.aborted) return;
      pendingPublishRef.current = false;
      send('web_publish_result', {
        publish_target: 'game',
        action: 'sign_in',
        outcome: 'failure',
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(account?.state),
        hook_id: hookId,
        entry_id: entryId,
      });
      onNotify?.(t("Couldn't start OpenDesign sign-in. Try again."), 'error');
    } finally {
      setSigningIn(false);
    }
  }

  return { account, signedIn, authorizing, signingIn, startSignIn };
}
