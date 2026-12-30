import { signupGrantImageModel, signupGrantUpgradeUrl, signupUsageState } from '../../shared/signup-grant.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { clearMediaBalanceCircuit, type MediaBalanceCircuitRedis } from './media-balance-circuit.ts';
import { gatewayCallContextFromAuth, hasSpendableWalletBalance, type PlatformModelGateway } from './model-gateway.ts';

export async function resolveMediaSignupGrant(
  deps: { gateway: PlatformModelGateway; balanceCircuitRedis?: MediaBalanceCircuitRedis; consoleUrl: string },
  auth: AuthContext,
  input: { modelId: string; grantOnly: boolean; referenceRequest: boolean; readOnly?: boolean },
) {
  const billing = await deps.gateway.getBillingSummary?.(gatewayCallContextFromAuth(auth), { refresh: true });
  if (!input.readOnly && hasSpendableWalletBalance(billing)) {
    await clearMediaBalanceCircuit(auth.workspaceId, { redis: deps.balanceCircuitRedis });
  }
  const grant = billing?.signupGrantUsage;
  const signupGrantModelIds = grant?.models?.length
    ? grant.models.map(model => model.modelId).filter((id): id is string => typeof id === 'string')
    : undefined;
  const rule = signupGrantImageModel(grant, input.modelId);
  // Legacy offers only fund text prompts. Keep ordinary reference jobs on their existing route.
  if (!grant || !rule || (!input.grantOnly && input.referenceRequest && rule.imageToImage !== true)) {
    return { preflightBilling: billing, signupGrantModelIds, activeGrantRule: undefined };
  }
  const state = signupUsageState(grant);
  const free = billing?.plan === 'free' && !billing.unavailable && billing.hasWalletBalance !== true;
  if (auth.entry === 'mcp' && free && billing.hasBalance === false && (state === 'exhausted' || state === 'expired')) {
    throw new CloudError('FORBIDDEN', 'Your free signup image credit is used up.', {
      status: 403, applied: false, details: { upgradeUrl: signupGrantUpgradeUrl(deps.consoleUrl) },
    });
  }
  const useSignupCredit = input.grantOnly || (free && billing.mediaEntitlement === 'not-included');
  return { preflightBilling: billing, signupGrantModelIds, activeGrantRule: state === 'active' && useSignupCredit ? rule : undefined };
}
