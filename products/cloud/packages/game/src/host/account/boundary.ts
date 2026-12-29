import { useEffect, useSyncExternalStore } from 'react';
import { gameAccount, startAccountLogin } from './index.ts';

export { subscribeAccountChanged, notifyAccountChanged, accountGatewayRequest, reportAuthFailure } from './index.ts';
export { notifyUpgradePlansOpened } from '../billing/upgrade.ts';

export function useAccountLifetime(reset?: () => void) {
  const account = gameAccount();
  const signal = useSyncExternalStore(account.subscribe, account.lifetime);
  useEffect(() => {
    // One listener per module, retained across temporary unmounts of the conversation.
    if (reset) signal.addEventListener('abort', reset, { once: true });
  }, [signal, reset]);
  return signal;
}

export function usePublishSession(enabled: boolean) {
  const account = gameAccount();
  const session = useSyncExternalStore(account.subscribeView, account.publishSession);
  return enabled ? session : undefined;
}

export function runUpgradeHandoff(open: () => Promise<boolean | void>, wait: () => void, onOpened?: () => void) {
  const account = gameAccount();
  const signal = account.lifetime();
  void open().then(opened => {
    if (signal.aborted || opened === false) return;
    wait();
    onOpened?.();
  }, () => {
    if (!signal.aborted) account.unavailable('billing');
  });
}

export function startPublishSignIn({ hookId, entryId }: { hookId: string; entryId: string }) {
  const account = gameAccount();
  const failed = account.failureHandler('sign-in');
  void startAccountLogin({ hookId, entryId }).catch(failed);
}

export function startHostedAuthRenewal({ hookId = 'session_expired_401' }: { hookId?: string; returnTo?: string; entryType?: string } = {}) {
  const account = gameAccount();
  const failed = account.failureHandler('sign-in');
  void startAccountLogin({ hookId }).catch(failed);
}
