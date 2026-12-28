import type { AccountStatus, OpenDesignWorkspaceSummary } from '@shared/types';

export function formatUsd(value: number | undefined | null, decimals = 4): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `$${value.toFixed(decimals)}`;
}

export function formatCompactUsd(value: number | undefined | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value === 0) return '$0.0000';
  if (value >= 10) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

export function formatPlanTierLabel(plan: string | undefined, isZh: boolean): string | null {
  const normalized = plan?.trim().toLowerCase();
  if (!normalized) return null;
  switch (normalized) {
    case 'plus':
      return 'Plus';
    case 'pro':
      return 'Pro';
    case 'go':
      return 'Go';
    case 'team':
      return isZh ? 'Team 团队版' : 'Team';
    case 'enterprise':
      return isZh ? 'Enterprise 企业版' : 'Enterprise';
    case 'free':
      return isZh ? 'Free 免费版' : 'Free';
    default:
      return plan!.trim().toUpperCase();
  }
}

export function pendingPlanLabel(isZh: boolean): string {
  return isZh ? '套餐待获取' : 'Plan pending';
}

export function formatWorkspaceScope(
  account: AccountStatus | null | undefined,
  isZh: boolean,
): {
  isTeam: boolean;
  kindLabel: string;
  displayName: string;
  shortBadge: string;
} {
  const isTeam = account?.workspaceType === 'team';
  const rawName = account?.workspaceName?.trim() || account?.activeWorkspace?.workspaceName?.trim();
  if (isTeam) {
    const displayName = rawName || account?.workspaceId || (isZh ? '团队工作区' : 'Team workspace');
    return {
      isTeam: true,
      kindLabel: isZh ? '团队工作区' : 'Team workspace',
      displayName,
      shortBadge: displayName,
    };
  }
  const displayName = rawName || (isZh ? '个人空间' : 'Personal space');
  return {
    isTeam: false,
    kindLabel: isZh ? '个人空间' : 'Personal space',
    displayName,
    shortBadge: isZh ? '个人' : 'Personal',
  };
}

export function canManageWorkspaceBilling(account: AccountStatus): boolean {
  const workspace = account.activeWorkspace;
  if (!workspace || (account.workspaceId && account.workspaceId !== workspace.workspaceId)) return false;
  const permission = workspace.permissions?.canManageBilling ?? workspace.canManageBilling;
  // The standalone connector currently reports the selected role without permission flags.
  if (permission !== undefined) return permission === true;
  return (workspace.role ?? account.workspaceRole)?.trim().toLowerCase() === 'owner';
}

export function formatWorkspaceOptionLabel(
  workspace: OpenDesignWorkspaceSummary,
  isZh: boolean,
): string {
  const prefix =
    workspace.workspaceType === 'team'
      ? isZh
        ? '团队'
        : 'Team'
      : isZh
        ? '个人'
        : 'Personal';
  let role = workspace.role?.trim();
  switch (role?.toLowerCase()) {
    case 'owner':
      role = isZh ? '所有者' : 'Owner';
      break;
    case 'member':
      role = isZh ? '成员' : 'Member';
      break;
  }
  // Keep the role visible when the switcher truncates a long workspace name.
  return [prefix, role, workspace.workspaceName].filter(Boolean).join(' · ');
}
