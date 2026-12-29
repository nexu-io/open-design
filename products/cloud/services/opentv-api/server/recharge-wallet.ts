import { z } from 'zod';
import { fetchOpenDesignJson } from './providers/opendesign.ts';

const currentWorkspace = z.object({
  workspaceId: z.string().min(1),
  activeWorkspaceId: z.string().min(1),
  workspaceMemberId: z.string().min(1),
  workspaceName: z.string().min(1),
  role: z.string(),
  lifecycleState: z.string(),
  permissions: z.object({ canManageBilling: z.boolean() }),
});

const manualRechargeCampaignSchema = z.object({
  startsAt: z.string().datetime(),
  endsBefore: z.string().datetime(),
});

const firstRechargeMaxUsdSchema = z.number().int().min(10).max(2_147_483_647);

const billingSnapshot = z.object({
  workspaceId: z.string(),
  workspaceMemberId: z.string(),
  apiWallet: z.object({
    enabled: z.literal(true),
    balanceUsd: z.string().regex(/^\d+(?:\.\d{1,4})?$/),
  }),
  plan: z.object({}).nullable().optional(),
  permissions: z.object({ canRecharge: z.boolean() }).optional(),
  // Optional promo eligibility fields from AMR; degrade safely if absent or malformed.
  firstRechargeMaxUsd: firstRechargeMaxUsdSchema.optional().catch(undefined),
  manualRechargeCampaign: manualRechargeCampaignSchema.optional().catch(undefined),
});

function walletError(status = 502) {
  return Object.assign(new Error('Unable to read the current workspace API wallet.'), { status });
}

export async function readRechargeWallet(apiUrl: string, token: string) {
  if (!token.trim()) throw walletError(401);
  const base = apiUrl.replace(/\/+$/, '');
  const signal = AbortSignal.timeout(8_000);

  async function get(path: string): Promise<unknown> {
    const response = await fetchOpenDesignJson(`${base}/api/v1/workspaces/${path}`, token, { signal });
    if (signal.aborted) throw walletError(504);
    if (!response.ok) throw walletError(response.status || 502);
    return response.data;
  }

  const current = currentWorkspace.safeParse(await get('current'));
  if (!current.success) throw walletError();
  const { workspaceId, workspaceName, activeWorkspaceId, workspaceMemberId } = current.data;
  if (workspaceId !== activeWorkspaceId) throw walletError(409);

  const data = await get(`${encodeURIComponent(workspaceId)}/billing/snapshot`);
  if (z.object({ apiWallet: z.object({ enabled: z.literal(false) }) }).safeParse(data).success) throw walletError(403);
  const snapshot = billingSnapshot.safeParse(data);
  if (!snapshot.success) throw walletError();
  if (snapshot.data.workspaceId !== workspaceId || snapshot.data.workspaceMemberId !== workspaceMemberId) {
    throw walletError(409);
  }

  // Round the decimal string directly so half cents such as 1.0050 survive conversion.
  const [dollars, fraction = ''] = snapshot.data.apiWallet.balanceUsd.split('.');
  const cents = fraction.padEnd(3, '0');
  const balanceCents = Number(dollars + cents.slice(0, 2)) + Number(cents[2] >= '5');
  if (!Number.isSafeInteger(balanceCents)) throw walletError();
  const canRecharge = current.data.role === 'owner' && current.data.lifecycleState === 'active'
    && current.data.permissions.canManageBilling && !!snapshot.data.plan && snapshot.data.permissions?.canRecharge === true;
  const firstRechargeMaxUsd = canRecharge ? snapshot.data.firstRechargeMaxUsd : undefined;
  const repeatCampaign = snapshot.data.manualRechargeCampaign;
  return {
    workspaceId,
    workspaceName,
    balanceCents,
    canRecharge,
    ...(firstRechargeMaxUsd !== undefined ? { firstTopUp: true, firstRechargeMaxUsd } : {}),
    ...(repeatCampaign ? { repeatCampaign } : {}),
  };
}
