import type { AccountSummary } from '../../../shared/provider-directory';
import type { SignupGrant, SignupGrantUsage } from '../../../shared/signup-grant';

export interface CloudWorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  role: 'owner' | 'admin' | 'editor' | 'viewer';
  externalWorkspaceId?: string | null;
  workspaceType?: 'personal' | 'team' | 'none' | string;
  lifecycleState?: string;
  effectiveWriteAccess?: 'writable' | 'read_only' | 'unknown';
  memberCount?: number | null;
}

export interface CloudAccountSummary extends AccountSummary {
  userId?: string;
  appUserId?: string | null;
  authMode?: 'oidc' | 'dev';
  authMethod?: 'session_cookie' | 'pat' | 'oauth_bearer' | 'oidc_jwt' | 'dev_bypass';
  upgradeHandoffEnabled?: boolean;
  patAuthEnabled?: boolean;
  activeWorkspace?: CloudWorkspaceSummary | null;
  workspaces?: CloudWorkspaceSummary[];
  mediaEntitlement?: 'included' | 'not-included' | 'unknown';
  signupGrant?: SignupGrant | null;
  hasBalance?: boolean;
  walletBalanceUsd?: string | null;
  hasWalletBalance?: boolean;
  signupGrantUsage?: SignupGrantUsage;
  modelGateway?: {
    provider: string;
    mode: 'opendesign' | 'mock';
    availableModelCount?: number;
  };
}

export interface CloudSummaryApiResponse {
  authenticated?: boolean;
  authMode?: 'oidc' | 'dev';
  authMethod?: CloudAccountSummary['authMethod'];
  upgradeHandoffEnabled?: boolean;
  patAuthEnabled?: boolean;
  consoleUrl?: string;
  user?: {
    id?: string;
    appUserId?: string | null;
    email?: string | null;
    displayName?: string | null;
    name?: string | null;
    avatarUrl?: string | null;
    planTier?: string | null;
  } | null;
  activeWorkspace?: CloudWorkspaceSummary | null;
  workspaces?: CloudWorkspaceSummary[];
  billing?: {
    plan?: string;
    mediaEntitlement?: 'included' | 'not-included' | 'unknown';
    hasBalance?: boolean;
    walletBalanceUsd?: string | number | null;
    hasWalletBalance?: boolean;
    signupGrant?: unknown;
    signupGrantUsage?: unknown;
    imageResolutionLimits?: unknown;
    balanceUsd?: number | null;
    billingInterval?: 'month' | 'year';
    unavailable?: boolean;
  };
  modelGateway?: {
    provider: string;
    mode: 'opendesign' | 'mock';
    availableModelCount?: number;
  };
  // Legacy AccountSummary fields (accepted for mocked unit tests)
  state?: AccountSummary['state'];
  signupGrantUsage?: unknown;
  imageResolutionLimits?: unknown;
  plan?: string;
  balance?: string | number | null;
  billingInterval?: AccountSummary['billingInterval'];
  quota?: AccountSummary['quota'];
  billingUnavailable?: boolean;
  billingError?: { status: number; code?: string };
  error?: string;
  errorCode?: AccountSummary['errorCode'];
}

export type CloudSummaryEpochStamp = {
  resumeOneTap?: () => void;
  accountEpoch: number;
  billingEpoch: number;
  isBilling: boolean;
};

export type PendingCloudSummaryEntry = {
  promise: Promise<CloudSummaryApiResponse>;
  accountEpoch: number;
  billingEpoch: number;
};
