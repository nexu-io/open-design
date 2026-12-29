import { captureDraft } from '../account/draft.ts';
import { showGuestPrompt, startGuestRedirect } from '../account/guestPrompt.ts';
import { useCallback } from 'react';
import { getGameHost, isCurrentGameHost } from '../binding.ts';
import type { UpgradeRequest } from '@opendesignai/contracts';
import type { AccountSummary } from '../../../../../shared/provider-directory.ts';
import type { EntitlementModalRequest } from '../../../../../studio/src/motion/entitlementModalBus.ts';
import type { GameAccount } from '../account/session.ts';
import { currentReturnToPath, gameAccount } from '../account/index.ts';
import { campaignActive, campaignPlansAttribution, YEAR_END_CAMPAIGN, type Source } from './campaignAttribution.ts';

type Plans = ReturnType<typeof campaignPlansAttribution>;
type Detail = { entryId: string; hookId: string; studioId?: string };
type Destination = 'amr_plans' | 'landing_pricing' | 'sign_in';

export function readAccountPlan(summary?: AccountSummary | null) {
  if (summary?.state === 'signed-in' && !summary.billingUnavailable) return summary.plan?.trim().toLowerCase() || undefined;
}

// Provider ranking follows the cloud catalog even though checkout uses routed actions.
export const isCloudWebMode = () => getGameHost().account.diskless();

// The legacy hosted-web branch navigates an anchor directly. Select the routed branch
// for shell-owned checkout and sign-in, independently of diskless storage mode.
export const useCloudWebMode = () => false;
export const hasEntitlementModalListeners = () => gameAccount().read().state !== 'unavailable';
// Game starts shell sign-in in the original gesture. The progress layer has no provider picker.
export const usesEmbeddedGuestSignIn = () => false;

export function openEntitlementModal(request: EntitlementModalRequest) {
  const account = gameAccount();
  const { hookId, entryId, mode, attribution, onAuthCancel, onAuthSuccess } = request;
  const returnTo = currentReturnToPath();
  const failed = account.failureHandler(mode === 'guest' ? 'sign-in' : 'billing');
  if (mode === 'guest') {
    // The draft is captured only when the guest commits to the full-page sign-in.
    const login = (id = entryId, signal?: AbortSignal) => {
      const intent = captureDraft(request.onBeforeAuthRedirect, returnTo);
      return account.login({ hookId, entryId: id, mode, returnTo, intent, onAuthSuccess, signal, onAuthCancel: signal ? undefined : onAuthCancel });
    };
    const id = entryId ?? crypto.randomUUID();
    const shown = showGuestPrompt({
      hookId, entryId: id, signInClickTracked: request.signInClickTracked, attribution, draftPreserved: request.draftPreserved,
      cancel: () => onAuthCancel?.(),
      start: options => startGuestRedirect(options, () => login(id, options.signal)),
    });
    if (!shown) void login().catch(failed);
    return;
  }
  void account.billing.open({ hookId, entryId, mode, returnTo, attribution }).catch(failed);
}

function plansRequest(detail: Plans, returnTo: string): UpgradeRequest {
  const { hookId, entryId, placement, studioId, modality, gameId, templateId } = detail;
  return {
    mode: 'upgrade', hookId, entryId, returnTo,
    attribution: {
      studioId, placement, sceneId: gameId ?? templateId,
      modality: modality === 'all' ? undefined : modality,
      ...(campaignActive() && { campaignId: YEAR_END_CAMPAIGN }),
    },
  };
}

export async function openPlansDialogWith(detail: Plans) {
  const account = gameAccount();
  await account.billing.open(plansRequest(detail, currentReturnToPath()));
}

const pending = new WeakMap<GameAccount, Detail & { epoch: number }>();

function arm(account: GameAccount, detail: Detail) {
  pending.set(account, { ...detail, epoch: account.epoch() });
}

export function useCheckoutReturnRefresh(_page: string, hookId: string, context?: { studioId?: string }, options?: { enabled?: boolean }) {
  const account = gameAccount();
  const enabled = options?.enabled !== false;
  const studioId = context?.studioId;
  return useCallback((entryId: string) => {
    if (enabled) arm(account, { hookId, entryId, studioId });
  }, [account, enabled, hookId, studioId]);
}

export function markExternalCheckoutPending(hookId: string, entryId: string, context?: { studioId?: string }) {
  arm(gameAccount(), { hookId, entryId, studioId: context?.studioId });
}

export function clearUpgradeIntent() {
  pending.delete(gameAccount());
}

export function notifyUpgradePlansOpened(detail: Detail) {
  const account = gameAccount();
  const previous = pending.get(account);
  if (previous && (previous.epoch !== account.epoch() || previous.entryId !== detail.entryId)) return;
  pending.delete(account);
  // The shell pushes subsequent checkout returns via summaryChanged.
  void account.billing.refresh();
}

export function routeUpgradeClick(event: { preventDefault(): void }, source: Source, entryId: string, options: {
  context?: Parameters<typeof campaignPlansAttribution>[2];
  signedIn?: boolean;
  report?: (destination: Destination) => void;
} = {}) {
  event.preventDefault();
  const host = getGameHost();
  const account = gameAccount();
  const detail = campaignPlansAttribution(source, entryId, options.context);
  const request = plansRequest(detail, currentReturnToPath());
  arm(account, detail);
  const lifetime = account.lifetime();
  const active = () => !lifetime.aborted && isCurrentGameHost(host) && pending.get(account)?.entryId === entryId;
  const failed = () => {
    if (!active()) return;
    pending.delete(account);
    account.unavailable('billing');
  };

  async function open(afterLogin: boolean) {
    const epoch = account.epoch();
    if (afterLogin) await account.billing.refresh();
    if (!active() || account.epoch() !== epoch) return false;
    const checkout = detail.hookId === 'header_pricing';
    const { hookId, attribution } = request;
    await account.billing.open(checkout ? { hookId, entryId, attribution } : request);
    if (!active() || account.epoch() !== epoch) return false;
    pending.delete(account);
    if (!afterLogin) options.report?.(checkout ? 'landing_pricing' : 'amr_plans');
    return true;
  }

  if (account.owner()) {
    return open(false).catch(() => { failed(); return false; });
  } else {
    const rejected = account.failureHandler('sign-in');
    return account.login({
      hookId: detail.hookId, entryId, returnTo: request.returnTo,
      onAuthSuccess: async () => { await open(true).catch(failed); },
      onAuthCancel: () => { if (active()) pending.delete(account); },
    }).then(() => {
      if (active()) options.report?.('sign_in');
      return false;
    }, error => { rejected(error); return false; });
  }
}
