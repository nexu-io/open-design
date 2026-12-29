import type { RemovalOwner } from './member-removals.js';
import type { DesignBillingScope } from './design-auth-context.js';
import { DesignAccessError, validId, type DesignAuthority } from './design-authorize.js';

interface AmrOptions {
  /** Trusted server configuration. Never take either value from browser headers. */
  origin: string;
  internalToken: string;
  fetcher?: typeof fetch;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

/** Read-only AMR calls. Pricing, actual funding decisions and settlement stay upstream. */
export function createAmrAuthority({ origin, internalToken, fetcher = fetch }: AmrOptions): DesignAuthority & {
  removedMembers(owner: RemovalOwner): Promise<ReadonlySet<string>>;
  billingSummary(authUserId: string, scope: Omit<DesignBillingScope, 'requestId'>): Promise<Record<string, unknown>>;
} {
  const base = new URL(origin);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash || !internalToken.trim()) {
    throw new Error('Invalid AMR service configuration');
  }

  async function read(url: URL, headers: Record<string, string>, billing = false) {
    try {
      const response = await fetcher(url, {
        method: 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { ...headers, 'x-internal-token': internalToken, accept: 'application/json' },
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 403 || (!billing && response.status === 404)) {
          throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Workspace access denied');
        }
        if (billing && response.status === 429) {
          throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Billing rate limited', 429);
        }
        if (billing && response.status === 402) {
          throw new DesignAccessError('QUOTA_EXCEEDED', 'Funding declined', 402);
        }
        throw new Error('Upstream unavailable');
      }
      return object(await response.json());
    } catch (error) {
      if (error instanceof DesignAccessError) throw error;
      throw new DesignAccessError(billing ? 'SERVICE_UNAVAILABLE' : 'AUTH_UNAVAILABLE', 'AMR check unavailable');
    }
  }

  async function billingSummary(authUserId: string, scope: Omit<DesignBillingScope, 'requestId'>) {
    if (![authUserId, scope.appUserId, scope.workspaceId, scope.workspaceMemberId].every(validId)) {
      throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid billing scope');
    }
    const url = new URL('/api/internal/billing/summary/' + encodeURIComponent(scope.appUserId), base);
    url.searchParams.set('workspaceId', scope.workspaceId);
    const summary = await read(url, {
      'x-opendesign-user-id': authUserId,
      'x-vela-workspace-id': scope.workspaceId,
      'x-workspace-team-id': scope.workspaceId,
      'x-workspace-member-id': scope.workspaceMemberId,
    }, true);
    const amount = summary.balanceUsd ?? summary.totalAvailableCreditsUsd ?? object(summary.wallet).balanceUsd;
    if (summary.unavailable === true ||
        (summary.billingScopeVersion !== undefined && summary.billingScopeVersion !== 2) ||
        (summary.appUserId !== undefined && summary.appUserId !== scope.appUserId) ||
        (summary.workspaceId !== undefined && summary.workspaceId !== scope.workspaceId) ||
        (summary.workspaceMemberId !== undefined && summary.workspaceMemberId !== scope.workspaceMemberId) ||
        !(typeof amount === 'number' || (typeof amount === 'string' && /^-?\d+(\.\d+)?$/.test(amount))) ||
        !Number.isFinite(Number(amount))) {
      throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Workspace billing unavailable');
    }
    return summary;
  }

  return {
    billingSummary,
    async removedMembers(owner) {
      const { authUserId, appUserId, workspaceId, workspaceMemberId } = owner;
      if (![authUserId, appUserId, workspaceId, workspaceMemberId].every(validId)) {
        throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid removal scope');
      }
      const url = new URL('/api/internal/identity/' + encodeURIComponent(authUserId), base);
      url.searchParams.set('workspaceId', workspaceId);
      url.searchParams.set('includeWorkspaces', 'false');
      url.searchParams.set('includeMemberRemovals', '1');
      const data = await read(url, {});
      const ws = object(data.workspace);
      if (data.active !== true || data.status !== 'active' || data.accessRevokedAt != null ||
          data.authUserId !== authUserId || data.appUserId !== appUserId ||
          ws.workspaceType !== 'team' || ws.workspaceId !== workspaceId || ws.role !== 'owner' ||
          ws.workspaceMemberId !== workspaceMemberId ||
          (ws.lifecycleState !== 'active' && ws.lifecycleState !== 'billing_past_due' && ws.lifecycleState !== 'locked') ||
          !Array.isArray(data.memberRemovals)) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Current owner and removal records required');
      }
      const removed = new Map<string, string>();
      for (const raw of data.memberRemovals) {
        const { workspaceId: team, removedMemberId, ownerMemberId, removedAt } = object(raw);
        if (team !== workspaceId || !validId(removedMemberId) || !validId(ownerMemberId) ||
            removedMemberId === workspaceMemberId || removedMemberId === ownerMemberId ||
            typeof removedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(removedAt) ||
            !Number.isFinite(Date.parse(removedAt)) ||
            (removed.has(removedMemberId) && removed.get(removedMemberId) !== ownerMemberId)) {
          throw new DesignAccessError('AUTH_UNAVAILABLE', 'Invalid removal records');
        }
        removed.set(removedMemberId, ownerMemberId);
      }
      // Historical owner changes cannot authorize a transfer to a different recipient.
      return new Set([...removed].filter(([, recipient]) => recipient === workspaceMemberId).map(([id]) => id));
    },
    async membership(actor, workspaceId) {
      const url = new URL('/api/internal/identity/' + encodeURIComponent(actor.authUserId), base);
      url.searchParams.set('workspaceId', workspaceId);
      const data = await read(url, {});
      const ws = object(data.workspace);
      const { workspaceType, workspaceMemberId, role, lifecycleState, effectiveWriteAccess } = ws;
      if (data.active !== true || data.status !== 'active' || data.accessRevokedAt != null ||
          data.authUserId !== actor.authUserId || data.appUserId !== actor.appUserId ||
          ws.workspaceId !== workspaceId || !validId(workspaceMemberId) ||
          (role !== 'owner' && role !== 'admin' && role !== 'member') ||
          (workspaceType !== 'team' && workspaceType !== 'personal') ||
          (lifecycleState !== 'active' && lifecycleState !== 'billing_past_due' && lifecycleState !== 'locked')) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Current membership required');
      }
      return {
        workspaceId, workspaceMemberId, workspaceType, role, appUserId: actor.appUserId, membershipVersion: null,
        effectiveWriteAccess: lifecycleState === 'locked' ? 'read_only'
          : effectiveWriteAccess === 'writable' || effectiveWriteAccess === 'read_only' ? effectiveWriteAccess : 'unknown',
      };
    },

    async preflight(actor, scope) {
      if (scope.appUserId !== actor.appUserId || scope.workspaceId !== actor.workspaceId) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Billing scope mismatch');
      }
      await billingSummary(actor.authUserId, scope);
    },
  };
}
