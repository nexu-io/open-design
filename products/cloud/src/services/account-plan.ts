import type { AuthStore } from '../auth/store.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { gatewayCallContextFromAuth, type PlatformModelGateway } from './model-gateway.ts';

export interface AccountPlanSource {
  authStore?: Pick<AuthStore, 'findUserById'>;
  gateway?: Pick<PlatformModelGateway, 'getBillingSummary'>;
}

export async function loadAccountPlan(
  auth: AuthContext,
  source: AccountPlanSource,
  options: { signal?: AbortSignal; refresh?: boolean } = {},
) {
  const [user, billing] = await Promise.all([
    source.authStore?.findUserById(auth.userId) ?? null,
    source.gateway?.getBillingSummary?.(gatewayCallContextFromAuth(auth, { signal: options.signal }), {
      refresh: options.refresh ?? false,
    }) ?? null,
  ]);
  return { user, billing, planTier: billing?.plan ?? user?.planTier ?? null };
}
