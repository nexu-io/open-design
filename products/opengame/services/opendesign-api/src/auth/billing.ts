import type { IncomingHttpHeaders } from 'node:http';
import { createAmrAuthority } from './amr-authority.js';
import { AuthError, digest, required } from './common.js';
import { DesignAccessError, validId } from './design-authorize.js';
import { amr } from './identity.js';
import type { Session } from './session.js';

function selectedId(params: URLSearchParams, key: string, header: string | string[] | undefined) {
  const values = params.getAll(key);
  if (values.length > 1 || (header !== undefined && !validId(header)) ||
      (values.length && !validId(values[0]))) throw new AuthError(400, 'INVALID_WORKSPACE');
  if (header !== undefined && values.length && header !== values[0]) {
    throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
  }
  return values[0] ?? header;
}

function credits(value: unknown) {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

// A missing credit split does not erase a proven workspace wallet.
function displaySummary(raw: Record<string, unknown>, balanceUsd: string, owner: boolean) {
  const split = raw.balances as Record<string, unknown> | undefined;
  const totalAvailableCredits = credits(split?.totalAvailableCredits);
  const subscriptionCredits = credits(split?.subscriptionCredits);
  const rechargeCredits = credits(split?.rechargeCredits);
  if (totalAvailableCredits === null || subscriptionCredits === null || rechargeCredits === null) return null;
  return {
    workspaceId: null, workspaceBalance: null, balanceUsd, totalAvailableCredits, subscriptionCredits, rechargeCredits,
    membershipTier: typeof raw.membershipTier === 'string' ? raw.membershipTier : '',
    subscriptionStatus: typeof raw.subscriptionStatus === 'string' ? raw.subscriptionStatus : '',
    ...(typeof raw.creditsPerUsd === 'number' && raw.creditsPerUsd > 0 && { creditsPerUsd: raw.creditsPerUsd }),
    availableActions: owner && Array.isArray(raw.availableActions)
      ? raw.availableActions.filter(action => action === 'subscription_checkout' || action === 'billing_portal') : [],
  };
}

function walletResponse(session?: Session | null, wallet?: { balanceUsd: string; updatedAt: string | null }) {
  return {
    status: wallet ? 'available' : session ? 'unavailable' : 'signed_out',
    profile: 'cloud', user: session ? { id: session.appUserId, email: session.email, name: session.name ?? undefined } : null,
    balanceUsd: wallet?.balanceUsd ?? null, updatedAt: wallet?.updatedAt ?? null,
    fetchedAt: new Date().toISOString(), stale: false, source: wallet ? 'vela_api' : 'unavailable',
  };
}

export function createBilling(env: NodeJS.ProcessEnv, fetcher?: typeof fetch) {
  const identity = amr(env, fetcher);
  const authority = createAmrAuthority({
    origin: required(env.AMR_API_INTERNAL_URL || env.OPENDESIGN_API_URL, 'AMR API URL'),
    internalToken: required(env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY, 'AMR internal token'),
    ...(fetcher && { fetcher }),
  });
  let revision = 0n;

  return async function readBilling(path: string, params: URLSearchParams, headers: IncomingHttpHeaders,
    session: Session | null | undefined, resolve?: (workspaceId: string) => ReturnType<typeof identity.lookup>,
  ): Promise<{ status: number; body: object }> {
    const wallet = path === '/api/integrations/vela/wallet';
    if (!session) {
      if (wallet) return { status: 200, body: walletResponse() };
      throw new AuthError(401, 'UNAUTHORIZED');
    }
    const workspaceId = selectedId(params, 'workspaceId', headers['x-od-workspace-id'])
      ?? (wallet ? session.activeWorkspaceId : null);
    const expectedMember = selectedId(params, 'workspaceMemberId', headers['x-od-workspace-member-id']);
    if (wallet && !workspaceId) return { status: 200, body: walletResponse(session) };
    if (!validId(workspaceId) || (params.has('scope') && params.get('scope') !== 'workspace')) {
      throw new AuthError(400, 'INVALID_WORKSPACE');
    }
    const { authUserId, appUserId } = session;
    const member = async () => {
      const current = await (resolve ? resolve(workspaceId) : identity.lookup(authUserId, workspaceId, false));
      if (!current || current.appUserId !== appUserId) throw new AuthError(401, 'UNAUTHORIZED');
      const ws = current.workspace;
      if (!ws || ws.lifecycleState === 'deleted' || ws.lifecycleState === 'deleting' ||
          (expectedMember !== undefined && expectedMember !== ws.workspaceMemberId)) {
        throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
      }
      return ws;
    };
    const selected = await member();
    // AMR's user-only preflight and Link concurrency APIs cannot use an internal token.
    if (path === '/api/workspace/billing/preflight') {
      return { status: 404, body: { error: 'billing_preflight_unsupported' } };
    }
    if (path === '/api/workspace/billing/request-concurrency') {
      return { status: 200, body: { requestConcurrencyHint: null } };
    }
    if (!wallet && path !== '/api/workspace/billing') throw new AuthError(404, 'NOT_FOUND');
    const scope = { workspaceId, workspaceMemberId: selected.workspaceMemberId };
    const raw = await authority.billingSummary(authUserId, { ...scope, appUserId }).catch(error => {
      if (!(error instanceof DesignAccessError)) throw error;
      if (wallet && error.status >= 500) return null;
      throw new AuthError(error.status, error.code);
    });
    if (!raw) return { status: 200, body: walletResponse(session) };
    // AMR resolves explicit workspaceId to the active v2 member. Summary responses
    // may omit member IDs, so also reject a leave/rejoin during the read.
    const current = await member();
    if (current.workspaceMemberId !== selected.workspaceMemberId || current.role !== selected.role ||
        current.lifecycleState !== selected.lifecycleState) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');

    // AMR can change write access during grace without changing lifecycle or membership.
    // Discard that mixed observation. A stable read-only membership may still read billing.
    if (current.effectiveWriteAccess !== selected.effectiveWriteAccess) {
      throw new AuthError(503, 'SERVICE_UNAVAILABLE');
    }

    // totalAvailableCreditsUsd can be capped at zero while balanceUsd still reports debt.
    const amount = raw.balanceUsd;
    if (typeof amount !== 'string' || !/^-?\d+(\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount))) {
      if (wallet) return { status: 200, body: walletResponse(session) };
      throw new AuthError(503, 'SERVICE_UNAVAILABLE');
    }
    const updatedAt = typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : null;
    const money = { balanceUsd: amount, updatedAt, expiresAt: null };
    if (wallet) return { status: 200, body: walletResponse(session, money) };

    const status = raw.subscriptionEntitlementStatus ?? raw.subscriptionStatus;
    const billing = {
      planId: typeof raw.membershipTier === 'string' && raw.membershipTier.trim() || null,
      billingState: typeof status === 'string' && ['active', 'past_due', 'canceled', 'inactive', 'locked', 'free'].includes(status)
        ? status : null,
    };
    const binding = { ...scope, billingScopeVersion: 2 };
    const now = Date.now();
    const observation = { ...scope, observedAt: new Date(now).toISOString() };
    return { status: 200, body: {
      summary: displaySummary(raw, amount, current.role === 'owner' && current.workspaceType === 'personal'),
      workspaceBalance: { ...binding, ...money },
      workspaceSnapshot: {
        schemaVersion: 1, ...binding, billing, wallet: money,
        revisions: { billing: digest(JSON.stringify(billing)), wallet: digest(JSON.stringify(money)) },
      },
      // Normal reads retain the browser's polling fallback. Only a live authoritative
      // read carries a freshness witness, using the daemon's 30s/120s expiry windows.
      ...(params.get('freshness') === 'authoritative' && {
        authoritativeWorkspaceRead: observation,
        workspaceRuntime: {
          ...observation, status: 'fresh', revision: String(++revision), reason: 'authoritative',
          softExpiresAt: new Date(now + 30_000).toISOString(), hardExpiresAt: new Date(now + 120_000).toISOString(),
          retryAt: null, errorCode: null, sourceGapDetected: false,
        },
      }),
      ...(params.get('includePreflight') === '1' && { preflight: null }),
    } };
  };
}
