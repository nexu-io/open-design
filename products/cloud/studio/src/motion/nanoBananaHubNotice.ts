import { hasFreeWalletMediaAccess, isModelRunnableOnProvider } from '../../../shared/gateway';
import { type SignupGrantState, signupGrantImageModel, signupGrantState, signupUsageState } from '../../../shared/signup-grant';
import type { Translate } from '../i18n/I18n';
import type { useAccountSummary } from './AccountSettings';
import type { loadGateway } from './gatewayClient';
import { matchesModelHubText } from './modelHubMeta';

export function nanoBananaHubNotice(
  { account, error }: ReturnType<typeof useAccountSummary>,
  catalog: Awaited<ReturnType<typeof loadGateway>> | null | undefined,
  locale: string,
  t: Translate,
) {
  if (account?.state !== 'signed-in' || error || account.billingUnavailable) return;
  const providers = catalog?.status.providers ?? [];
  const hosted = providers.find(item => item.id === 'opendesign' && item.credentialSource === 'environment');
  if (hasFreeWalletMediaAccess(hosted) || (account.plan === 'free' && account.hasWalletBalance)) return;
  const runnable = catalog?.models.filter(model => model.provider === 'opendesign' && model.source === 'live'
    && model.modality === 'image' && matchesModelHubText('nano-banana-3', [model.modelId, model.label])
    && isModelRunnableOnProvider(model, providers)) ?? [];
  if (hosted?.signupGrantState === 'unknown' || hosted?.mediaEntitlement === 'included') return;
  const usage = account.signupGrantUsage;
  const legacy = account.signupGrant;
  const state = usage ? signupUsageState(usage) : signupGrantState(legacy);
  if (state === 'unknown') return;
  if (state !== 'active') return runnable.length ? undefined : { gift: t('No active signup gift remains.') };
  // An account balance alone does not identify a grant-eligible variant.
  const covered = usage
    ? hosted?.signupGrantState === 'active' && runnable.some(model => signupGrantImageModel(usage, model.modelId))
    : legacy && (hosted
      ? runnable.some(model => legacy.allowedModels.includes(model.modelId))
      : matchesModelHubText('nano-banana-3', legacy.allowedModels));
  if (!covered) return;
  const balance = usage ? usage.balanceUsd : legacy?.remainingUsd;
  const expiresAt = usage ? usage.expiresAt : legacy?.expiresAt;
  if (!balance || !Number.isFinite(Number(balance))) return;
  const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(Number(balance));
  return {
    gift: expiresAt ? t('Shared signup gift remaining: ${amount}. Expires {date}.', {
      amount, date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(expiresAt)),
    }) : `${t('Sign-in trial credit granted,')} $${amount}`,
  };
}

export function nanoBananaAvailabilityMessage(state: SignupGrantState | undefined, unavailable: boolean, uncovered: boolean) {
  if (unavailable) return 'Nano Banana 3 Lite is not currently available for this workspace.';
  if (state === 'expired') return 'Your signup gift has expired.';
  if (state === 'exhausted' || state === 'none') return 'No active signup gift remains.';
  if (uncovered) return 'This signup gift does not cover Nano Banana 3 Lite.';
  return 'Nano Banana 3 is not currently available for this workspace. Sync models and try again.';
}
