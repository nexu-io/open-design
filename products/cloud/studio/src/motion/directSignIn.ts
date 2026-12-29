import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../shared/entitlement-hooks';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { startAccountLogin } from './accountLogin';
import { gatewayRequest } from './gatewayClient';
import { newTrackingId } from './reporting';
import { notifyProvidersChanged } from './useProviderDirectory';

/**
 * Initiates the OpenDesign OAuth sign-in flow directly instead of routing to Settings > Account.
 * In hosted cloud mode, delegates to `startAccountLogin` (AMR OIDC SSO / desktop browser login);
 * in local mode, triggers `settings/account/login` and falls back to `onFallback` on failure.
 */
export async function startDirectAccountSignIn(hookId: EntitlementHookId, onFallback?: () => void): Promise<void> {
  const entryId = newTrackingId();
  try {
    if (getCachedCloudDisklessMode()) {
      await startAccountLogin({ hookId, entryId });
      return;
    }
    const started = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
      hookId,
      entryId,
    });
    notifyProvidersChanged();
    window.dispatchEvent(new Event('motion:account-changed'));
    const activationUrl = typeof started?.authorizationUrl === 'string' ? started.authorizationUrl.trim() : '';
    if (started?.state === 'authorizing' && started.browserOpened === false && activationUrl && typeof window !== 'undefined') {
      window.open(activationUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (started?.errorCode && started.state !== 'authorizing' && started.state !== 'signed-in') {
      onFallback?.();
    }
  } catch {
    onFallback?.();
  }
}
