import type { BillingSummary, CheckoutRequest, UpgradeAttribution, UpgradeRequest } from '@opendesignai/contracts';
import type { GameHost, Off } from '../types.ts';
import { planMediaEntitlement } from '../../../../../shared/account-plan.ts';

export type BillingHost = Pick<GameHost, 'billing' | 'signal'> & { billingEnabled?: boolean };

export function createBilling(host: BillingHost, changed: () => void) {
  const { billing, signal } = host;
  let summary: BillingSummary = { available: false };
  let firstRead: Promise<void> | undefined;
  let generation = 0;
  let version = 0;
  let dialog = 0;
  let unsubscribe: Off | undefined;
  let recover: ((next: BillingSummary) => void) | undefined;

  function watchRecovery(before: BillingSummary, reason: UpgradeAttribution['gateReason'], resume: () => unknown) {
    // A summary cannot establish concurrency, export or model-specific limits.
    if (reason !== 'insufficient_credits' && reason !== 'plan_locked') return;
    const current = generation;
    const opened = dialog;
    const deadline = Date.now() + 20 * 60_000;
    recover = next => {
      if (Date.now() >= deadline) { recover = undefined; return; }
      if (!next.available) return;
      const balanceIncreased = next.balance != null && before.balance != null && Number(next.balance) > Number(before.balance);
      const unlocked = (next.mediaEntitlement ?? planMediaEntitlement(next.plan)) === 'included'
        && (before.mediaEntitlement ?? planMediaEntitlement(before.plan)) === 'not-included';
      if (reason === 'insufficient_credits' ? !balanceIncreased : !unlocked) return;
      recover = undefined;
      void Promise.resolve().then(() => {
        if (!signal.aborted && generation === current && dialog === opened) return resume();
      }).catch(() => {
        if (!signal.aborted && generation === current) console.warn('Game action failed after billing recovery');
      });
    };
    recover(summary);
  }

  function update(next: BillingSummary) {
    version++;
    firstRead = undefined;
    summary = next.available ? next : { available: false };
    changed();
    recover?.(summary);
  }

  function refresh(force = true): Promise<void> {
    if (signal.aborted || !unsubscribe) return Promise.resolve();
    if (firstRead) return firstRead;
    const stamp = ++version;
    return billing.getSummary({ refresh: force }).then(result => {
      if (!signal.aborted && version === stamp) update(result.ok ? result.data : { available: false });
    }, () => {
      if (!signal.aborted && version === stamp) update({ available: false });
    });
  }

  // summaryChanged has no account id. Rebind the listener and invalidate every outstanding
  // read before exposing the next owner to consumers.
  function reset(signedIn: boolean, force = false) {
    const current = ++generation;
    version++;
    firstRead = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    recover = undefined;
    summary = { available: false };
    if (signedIn && host.billingEnabled !== false) {
      unsubscribe = billing.on('summaryChanged', next => {
        if (!signal.aborted && generation === current) update(next);
      });
      firstRead = refresh(force);
    }
  }

  async function forAccount<T>(request: Promise<T>) {
    const current = generation;
    const result = await request;
    signal.throwIfAborted();
    if (current !== generation) throw new Error('Billing account changed');
    return result;
  }

  async function open(request: UpgradeRequest | CheckoutRequest, onRecovered?: () => unknown) {
    const opening = ++dialog;
    recover = undefined;
    signal.throwIfAborted();
    if (firstRead) await forAccount(firstRead);
    if (!summary.available) throw new Error('Billing unavailable');
    // A post-login gate may precede the first read, and summaryChanged can
    // overtake the dialog acknowledgement. Snapshot between those boundaries.
    const before = summary;
    const attribution = request.attribution;
    if (attribution?.gateReason && attribution.userPlan === undefined) {
      request = { ...request, attribution: { ...attribution, userPlan: before.plan } };
    }
    const result = await forAccount('mode' in request
      ? billing.openUpgrade(request)
      : billing.openCheckout(request));
    if (!result.ok || !result.data.opened) throw new Error('Could not open billing');
    if (opening === dialog && onRecovered) watchRecovery(before, attribution?.gateReason, onRecovered);
  }

  async function resolutionCap(modelId?: string) {
    signal.throwIfAborted();
    const result = await forAccount(billing.getResolutionCap({ modelId }));
    if (!result.ok) throw new Error('Resolution limit unavailable');
    return result.data.cap;
  }

  return { reset, refresh, open, resolutionCap, loading: () => firstRead, read: () => summary };
}
