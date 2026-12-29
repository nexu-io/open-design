import { buildLoginUrl, navigateToHostedLogin } from '../motion/accountLogin';
import { currentReturnToPath, type AuthReturnEntryType } from '../motion/authRecoveryStore';
import { dispatchPrivateAccountChanged, subscribePrivateAccountChanged } from '../motion/swrCache';
import { publicUrl } from '../utils/publicBase';

export { notifyUpgradePlansOpened } from '../motion/upgradeRouting';

export function subscribeAccountChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  return subscribePrivateAccountChanged(listener);
}

export async function accountGatewayRequest(path: string, method?: string, body?: unknown): Promise<unknown> {
  const { gatewayRequest } = await import('../motion/gatewayClient');
  return gatewayRequest(path, method, body);
}

export async function reportAuthFailure({ status, code }: { status: number; code?: string }): Promise<boolean> {
  const { classifyAuthHttpError, notifyAuthRecovery } = await import('../motion/authRecoveryStore');
  const detail = classifyAuthHttpError(status, { code, errorCode: code });
  if (!detail || typeof window === 'undefined') return false;
  notifyAuthRecovery(detail);
  return true;
}

export function notifyAccountChanged() {
  dispatchPrivateAccountChanged(false);
}

// The standalone handoff belongs to the Studio session, which survives preview remounts.
export function useAccountLifetime(_reset?: () => void): AbortSignal | undefined {
  return undefined;
}

export function runUpgradeHandoff(open: () => void | Promise<void>, wait: () => void, onOpened?: () => void) {
  // Automatic handoffs survive a remount while the dialog is opening. Manual clicks route first.
  if (onOpened) {
    wait();
    const opened = open();
    if (opened) void opened.then(() => ({ opened: true }), error => ({ opened: false, error })).then(result => {
      if (result.opened) onOpened();
    });
  } else {
    open();
    wait();
  }
}

// Hosted standalone publishing reloads the page after sign-in.
export function usePublishSession(_enabled: boolean): AbortSignal | undefined {
  return undefined;
}

export function startPublishSignIn(attribution: { hookId: string; entryId: string; studio: string; workType: string }) {
  void navigateToHostedLogin(buildLoginUrl(undefined, attribution), { hookId: attribution.hookId });
}

export function startHostedAuthRenewal({
  returnTo = currentReturnToPath(),
  hookId = 'session_expired_401',
  entryType,
}: {
  returnTo?: string;
  hookId?: string;
  entryType?: AuthReturnEntryType;
} = {}) {
  void navigateToHostedLogin(
    buildLoginUrl(returnTo, { hookId }),
    { returnTo, hookId, entryType },
  );
}
