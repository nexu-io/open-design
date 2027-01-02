import type { CloudAccountSummary, CloudSummaryApiResponse, CloudWorkspaceSummary } from './cloudAccountTypes';
import { parseImageResolutionLimits } from '../../../shared/image-resolution-cap';
import { parseSignupGrant, parseSignupGrantUsage } from '../../../shared/signup-grant';
import { DEFAULT_CONSOLE_URL } from './accountOffer';

function normalizeBalance(value: string | number | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  return typeof value === 'number' ? String(value) : value;
}

function cleanId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && !/[\p{Cc}\p{Cf}\p{Z}]/u.test(id);
}

function privateUserId(id: unknown) {
  return cleanId(id) && !/@|%40/.test(id) ? id : undefined;
}

// An incomplete workspace still restricts a waiting draft to its user.
export function normalizeActiveWorkspace(workspace: CloudWorkspaceSummary) {
  return cleanId(workspace.id) ? workspace : { ...workspace, id: '' };
}

// Keep incomplete account summaries displayable without binding private data to an email.
export function privateAccountIdentity(value: CloudAccountSummary, previousScope: string | null | undefined) {
  const userId = privateUserId(value.userId);
  if (value.state !== 'signed-in' || !userId) return null;
  const workspaceId = value.activeWorkspace?.id;
  if (cleanId(workspaceId)) return { userId, workspaceId };
  // The default is only safe when this account has no known, more specific workspace.
  if (previousScope?.startsWith(`${userId}:`) && previousScope !== `${userId}:default`) return null;
  return { userId, workspaceId: 'default' };
}

export class InvalidAccountSummary extends Error {}

function isAuthenticatedSummary(raw: CloudSummaryApiResponse) {
  return raw?.authenticated === true && !!raw.user && typeof raw.user === 'object' && !Array.isArray(raw.user)
    && (raw.state === undefined || raw.state === 'signed-in');
}

export function isCacheableSummary(raw: CloudSummaryApiResponse) {
  return isAuthenticatedSummary(raw) && !!privateUserId(raw.user?.id);
}

export function normalizeAccountSummary(raw: CloudSummaryApiResponse): CloudAccountSummary {
  // The gateway returns an empty object when it cannot read the response body.
  const authenticated = isAuthenticatedSummary(raw);
  const guest = raw?.authenticated === false && (raw.state === undefined || raw.state === 'signed-out');
  const legacy = raw?.authenticated === undefined && (raw?.state === 'signed-in' || raw?.state === 'signed-out');
  if (!authenticated && !guest && !legacy) throw new InvalidAccountSummary('Could not update account');
  // Both formats can show the account menu without identifying a private owner.
  const userId = privateUserId(raw.user?.id);
  const activeWorkspace = raw.activeWorkspace && normalizeActiveWorkspace(raw.activeWorkspace);
  const consoleUrl = raw.consoleUrl || DEFAULT_CONSOLE_URL;
  if (raw.state) {
    return {
      state: raw.state,
      userId,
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
    userId,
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
