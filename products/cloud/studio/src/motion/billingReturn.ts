import { BILLING_RETURN_MARKER } from '../../../shared/billing-return-page';
import { currentProductId } from '../../../shared/product-identity';
import { cancelAuthPendingIntent } from './authRecoveryStore';
import { studioPathname } from '../utils/publicBase';

export function appendStudioReturnPage(params: URLSearchParams) {
  if (typeof window === 'undefined' || currentProductId() !== 'opengame') return;
  // The server sanitizes this hint and owns the fallback page.
  params.set('studioReturnPage', studioPathname() + window.location.search);
}

// A returning document has no in-memory task cache, so only the shared account summary needs a forced read.
let refreshAccount = false;

// This is a navigation hint, never a payment result or permission to resume work.
export function consumeBillingReturn(clearUpgradeIntent: () => void) {
  if (currentProductId() !== 'opengame') return;
  const url = new URL(window.location.href);
  if (url.searchParams.get(BILLING_RETURN_MARKER) !== '1') return;
  url.searchParams.delete(BILLING_RETURN_MARKER);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  cancelAuthPendingIntent();
  clearUpgradeIntent();
  refreshAccount = true;
}

export function takeBillingAccountRefresh() {
  const pending = refreshAccount;
  refreshAccount = false;
  return pending;
}
