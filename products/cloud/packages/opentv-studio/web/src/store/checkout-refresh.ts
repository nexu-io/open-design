import type { AccountStatus } from '@shared/types';
import { membership } from '../i18n/membership.ts';
import type { AppState } from './useAppStore';

const delays = [3000, 7000, 15000, 20000, 25000];
const tier = (account: AccountStatus) => account.plan ?? account.billing?.planTier;

// Loaded with the outbound link, so the first render needs no membership copy or polling code.
export function planCheckout(get: () => Pick<AppState, 'accountStatus' | 'refreshAccount' | 'locale' | 'pushToast'>) {
  const before = get().accountStatus;
  let timer: number | undefined;
  let cancelled = false;
  function cancel() {
    cancelled = true;
    if (timer !== undefined) window.clearTimeout(timer);
  }

  const sameScope = (account: AccountStatus | null) => account?.signedIn &&
    account.accountScope === before?.accountScope && account.userId === before?.userId &&
    account.workspaceId === before?.workspaceId;

  const check = async (attempt: number) => {
    // A newer visit or sign-out invalidates both queued and in-flight checks.
    if (cancelled) return;
    if (attempt && !sameScope(get().accountStatus)) return cancel();
    await get().refreshAccount(true, { skipModels: attempt > 0 });
    if (cancelled) return;
    const { accountStatus: account, locale, pushToast } = get();
    if (!before?.signedIn || !account || !sameScope(account)) return cancel();

    // The plan and its credit grant can arrive in separate snapshots.
    const changed = tier(account) && tier(account) !== tier(before);
    const grant = account.billing?.subscriptionCreditsUsd;
    const credited = grant !== undefined
      ? grant > (before.billing?.subscriptionCreditsUsd ?? 0)
      : (account.billing?.balanceUsd ?? 0) > (before.billing?.balanceUsd ?? 0);
    if (changed && (credited || attempt === delays.length)) {
      pushToast(membership[locale].updated, 'success');
      return cancel();
    }
    if (attempt === 0) pushToast(membership[locale].pending);
    if (attempt === delays.length) return cancel();
    timer = window.setTimeout(() => check(attempt + 1), delays[attempt]);
  };
  return { cancel, sync: () => check(0) };
}
