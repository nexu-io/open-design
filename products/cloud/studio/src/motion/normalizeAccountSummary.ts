import type { CloudAccountSummary, CloudSummaryApiResponse } from './cloudAccountTypes';
import { parseImageResolutionLimits } from '../../../shared/image-resolution-cap';
import { parseSignupGrant, parseSignupGrantUsage } from '../../../shared/signup-grant';
import { DEFAULT_CONSOLE_URL } from './accountOffer';

function normalizeBalance(value: string | number | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  return typeof value === 'number' ? String(value) : value;
}

// Keep incomplete account summaries displayable without binding private data to an email.
export function privateAccountIdentity(value: CloudAccountSummary, previousScope: string | null | undefined) {
  const id = value.userId;
  if (value.state !== 'signed-in' || typeof id !== 'string' || !id.trim() || /@|%40/.test(id)) return null;
  const workspaceId = value.activeWorkspace?.id?.trim();
  // The default is only safe when this account has no known, more specific workspace.
  if (!workspaceId && previousScope?.startsWith(`${id}:`) && previousScope !== `${id}:default`) return null;
  return { userId: id, workspaceId: workspaceId || 'default' };
}

export class InvalidAccountSummary extends Error {}

const cleanId = (id: unknown) => typeof id === 'string' && !!id && id === id.trim();

export function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  const id = raw?.user?.id;
  // A missing ID can still show the account menu. A padded or non-string one is not a real account.
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (!id || cleanId(id)) && (raw.state === undefined || raw.state === 'signed-in');
}

export function normalizeAccountSummary(raw: CloudSummaryApiResponse): CloudAccountSummary {
  // The gateway returns an empty object when it cannot read the response body.
  const authenticated = isAuthenticatedSummary(raw);
  const guest = raw?.authenticated === false && (raw.state === undefined || raw.state === 'signed-out');
  const legacy = raw?.authenticated === undefined && (raw?.state === 'signed-in' || raw?.state === 'signed-out');
  if (!authenticated && !guest && !legacy) throw new InvalidAccountSummary('Could not update account');
  // A malformed workspace is incomplete, but its user still limits who may see a waiting draft.
  const activeWorkspace = raw.activeWorkspace && !cleanId(raw.activeWorkspace.id) ? { ...raw.activeWorkspace, id: '' } : raw.activeWorkspace;
  const consoleUrl = raw.consoleUrl || DEFAULT_CONSOLE_URL;
  if (raw.state) {
    return {
      state: raw.state,
      userId: raw.user?.id,
      appUserId: raw.user?.appUserId ?? null,
      consoleUrl,
      user: raw.user
        ? {
            name: raw.user.name ?? raw.user.displayName ?? undefined,
            email: raw.user.email ?? undefined,
            ...(raw.user.avatarUrl ? { avatarUrl: raw.user.avatarUrl } : {}),
          }
        : undefined,
      plan: raw.plan,
      balance: normalizeBalance(raw.balance),
      billingInterval: raw.billingInterval ?? raw.billing?.billingInterval,
      quota: raw.quota,
      billingUnavailable: raw.billingUnavailable,
      imageResolutionLimits: raw.state === 'signed-in' && !raw.billingUnavailable ? parseImageResolutionLimits(raw.imageResolutionLimits) : undefined,
      signupGrantUsage: raw.state === 'signed-in' && !raw.billingUnavailable ? parseSignupGrantUsage(raw.signupGrantUsage) : undefined,
      billingError: raw.billingError,
      error: raw.error,
      errorCode: raw.errorCode,
      authMode: raw.authMode,
      authMethod: raw.authMethod,
      upgradeHandoffEnabled: raw.upgradeHandoffEnabled,
      patAuthEnabled: Boolean(raw.patAuthEnabled),
      activeWorkspace,
      workspaces: raw.workspaces,
      modelGateway: raw.modelGateway,
    };
  }
  const plan = raw.billing?.plan ?? raw.user?.planTier ?? undefined;
  return {
    state: authenticated ? 'signed-in' : 'signed-out',
    userId: raw.user?.id,
    appUserId: raw.user?.appUserId ?? null,
    consoleUrl,
    user: raw.user
      ? {
          name: raw.user.displayName ?? raw.user.name ?? undefined,
          email: raw.user.email ?? undefined,
          ...(raw.user.avatarUrl ? { avatarUrl: raw.user.avatarUrl } : {}),
        }
      : undefined,
    plan,
    balance: normalizeBalance(raw.billing?.balanceUsd),
    billingInterval: raw.billing?.billingInterval ?? raw.billingInterval,
    quota: raw.quota,
    billingUnavailable: raw.billing?.unavailable,
    billingError: raw.billingError,
    authMode: raw.authMode ?? 'oidc',
    authMethod: raw.authMethod,
    upgradeHandoffEnabled: raw.upgradeHandoffEnabled,
    patAuthEnabled: Boolean(raw.patAuthEnabled),
    activeWorkspace: activeWorkspace ?? null,
    workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : [],
    mediaEntitlement: raw.billing?.mediaEntitlement,
    signupGrant: parseSignupGrant(raw.billing?.signupGrant),
    hasBalance: raw.billing?.hasBalance,
    walletBalanceUsd: normalizeBalance(raw.billing?.walletBalanceUsd),
    hasWalletBalance: raw.billing?.hasWalletBalance,
    imageResolutionLimits: authenticated && !raw.billing?.unavailable ? parseImageResolutionLimits(raw.billing?.imageResolutionLimits) : undefined,
    signupGrantUsage: authenticated && !raw.billing?.unavailable ? parseSignupGrantUsage(raw.billing?.signupGrantUsage) : undefined,
    modelGateway: raw.modelGateway,
  };
}
