/**
 * Resolves a cloud workspace's saved default media models (`workspaces.default_models`)
 * and verifies each entry against BOTH the live AMR model catalog AND billing entitlement
 * (`buildGatewayStatus` + `isModelRunnableOnProvider`).
 *
 * - Fast-paths to `[]` with zero AMR calls when the workspace has no saved defaults.
 * - Fails closed to `[]` when billing entitlement is unavailable or unknown, and drops any
 *   live-but-unentitled flagship on Free/Go plans (preserves OPEND-8683).
 * - Uses a single shared AbortController/timeout budget so caller abort or timeout cancels
 *   in-flight AMR requests cleanly without blocking or failing a turn.
 */
import type { WorkspaceDefaultModelEntry } from '../../shared/agent-turn-context.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { isModelRunnableOnProvider, type Modality } from '../../shared/gateway.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import type { AuthStore } from '../auth/store.ts';
import { buildGatewayStatus, type GatewayCallContext, type PlatformModelGateway } from './model-gateway.ts';

export type WorkspaceDefaultMediaModelsResolver = (
  owner: CloudDataOwner,
  options?: { signal?: AbortSignal },
) => Promise<readonly WorkspaceDefaultModelEntry[]>;

const MODALITIES: readonly Modality[] = ['image', 'video', 'audio'];
const DEFAULT_TIMEOUT_MS = 2_500;
const IDENTITY_TTL_MS = 15_000;
const IDENTITY_CACHE_LIMIT = 500;

function stripProviderPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('opendesign:')) return trimmed.slice('opendesign:'.length).trim();
  return trimmed;
}

function runWithBudget<T>(
  timeoutMs: number,
  callerSignal: AbortSignal | undefined,
  fallback: T,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (callerSignal?.aborted) return Promise.resolve(fallback);
  const controller = new AbortController();
  return new Promise<T>(resolve => {
    let settled = false;
    const finish = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
      resolve(value);
    };
    const onCallerAbort = () => {
      controller.abort(callerSignal?.reason);
      finish(fallback);
    };
    const timer = setTimeout(() => {
      controller.abort(new Error('Workspace default media model lookup timed out'));
      finish(fallback);
    }, timeoutMs);
    timer.unref?.();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    fn(controller.signal).then(
      value => finish(value),
      () => finish(fallback),
    );
  });
}

export function createWorkspaceDefaultMediaModelsResolver(deps: {
  authStore: Pick<AuthStore, 'findWorkspaceById' | 'findMembership'>;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  gateway: Pick<PlatformModelGateway, 'listMediaModels' | 'getBillingSummary'>;
  now?: () => number;
  timeoutMs?: number;
  identityTtlMs?: number;
}): WorkspaceDefaultMediaModelsResolver {
  const now = deps.now ?? (() => Date.now());
  const timeoutMs = Math.max(50, Math.floor(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const identityTtlMs = Math.max(1_000, Math.floor(deps.identityTtlMs ?? IDENTITY_TTL_MS));
  const ctxCache = new Map<string, { ctx: GatewayCallContext; expiresAt: number }>();
  const inflight = new Map<string, Promise<GatewayCallContext | null>>();

  const resolveCallContext = (owner: CloudDataOwner): Promise<GatewayCallContext | null> => {
    const key = `${owner.workspaceId}:${owner.userId}`;
    const currentNow = now();
    const hit = ctxCache.get(key);
    if (hit && currentNow < hit.expiresAt) {
      ctxCache.delete(key);
      ctxCache.set(key, hit);
      return Promise.resolve(hit.ctx);
    }
    if (hit) ctxCache.delete(key);

    const existing = inflight.get(key);
    if (existing) return existing;

    const pending = (async (): Promise<GatewayCallContext | null> => {
      const membership = await deps.authStore.findMembership(owner.workspaceId, owner.userId);
      if (!membership) return null;

      let ctx: GatewayCallContext;
      if (deps.amrIdentity) {
        const expectedWsId = membership.workspace.externalWorkspaceId?.trim();
        const oidcSub = membership.user.oidcSub?.trim();
        if (!expectedWsId || !oidcSub) return null;
        const lookup = await deps.amrIdentity.lookupIdentity(oidcSub, { externalWorkspaceId: expectedWsId });
        if (
          lookup.kind !== 'ok'
          || lookup.data.active !== true
          || lookup.data.workspace?.workspaceId !== expectedWsId
          || !lookup.data.workspace.workspaceMemberId?.trim()
          || !lookup.data.workspace.role
        ) {
          return null;
        }
        ctx = {
          workspaceId: owner.workspaceId,
          externalWorkspaceId: lookup.data.workspace.workspaceId,
          externalUserId: lookup.data.authUserId,
          appUserId: lookup.data.appUserId,
          amrWorkspaceMemberId: lookup.data.workspace.workspaceMemberId,
          amrWorkspaceRole: lookup.data.workspace.role,
          amrWorkspaceLifecycleState: lookup.data.workspace.lifecycleState,
        };
      } else {
        ctx = {
          workspaceId: owner.workspaceId,
          externalWorkspaceId: membership.workspace.externalWorkspaceId,
          externalUserId: membership.user.oidcSub,
          appUserId: membership.user.appUserId ?? null,
        };
      }

      if (ctxCache.size >= IDENTITY_CACHE_LIMIT) {
        const oldest = ctxCache.keys().next().value;
        if (oldest !== undefined) ctxCache.delete(oldest);
      }
      ctxCache.set(key, { ctx, expiresAt: now() + identityTtlMs });
      return ctx;
    })().finally(() => {
      if (inflight.get(key) === pending) inflight.delete(key);
    });

    inflight.set(key, pending);
    return pending;
  };

  return (owner, options) =>
    runWithBudget(timeoutMs, options?.signal, [], async signal => {
      if (!deps.gateway.getBillingSummary) return [];
      const ws = await deps.authStore.findWorkspaceById(owner.workspaceId);
      const saved = ws?.defaultModels;
      if (!saved || signal.aborted) return [];
      const requested = MODALITIES
        .map(modality => {
          const raw = saved[modality];
          const modelId = typeof raw === 'string' ? stripProviderPrefix(raw) : '';
          return modelId ? { modality, modelId } : null;
        })
        .filter((entry): entry is { modality: Modality; modelId: string } => entry !== null);
      if (!requested.length) return [];

      const baseCtx = await resolveCallContext(owner);
      if (!baseCtx || signal.aborted) return [];

      const callCtx: GatewayCallContext = { ...baseCtx, signal };
      const [liveModels, billing] = await Promise.all([
        deps.gateway.listMediaModels(callCtx, { refresh: false }),
        deps.gateway.getBillingSummary(callCtx, { refresh: false }),
      ]);
      if (signal.aborted || !billing || billing.unavailable || billing.mediaEntitlement === 'unknown') {
        return [];
      }

      const { providers } = buildGatewayStatus(liveModels, {}, billing);
      const verified: WorkspaceDefaultModelEntry[] = [];
      for (const { modality, modelId } of requested) {
        const matched = liveModels.find(
          model =>
            model.modality === modality
            && model.source === 'live'
            && (model.modelId === modelId || model.id === `opendesign:${modelId}`),
        );
        if (!matched || !isModelRunnableOnProvider(matched, providers)) continue;
        verified.push({
          modality,
          modelId: matched.modelId,
          ...(matched.label && matched.label !== matched.modelId ? { label: matched.label } : {}),
        });
      }
      return verified;
    });
}
