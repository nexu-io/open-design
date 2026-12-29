import type { ProductId } from '../../shared/product-identity.ts';
import type { GatewayCallContext } from './model-gateway.ts';

/**
 * Host attribution for AMR usage, sent with the header name the AMR CLI runtime uses. The value is
 * the running product (`opengame` for OpenGame service images, `openmotion` for OpenMotion builds).
 * Presigned storage transfers never carry it.
 */
export const AMR_CLIENT_SOURCE_HEADER = 'X-AMR-Client-Source';

export interface AmrUpstreamIdentity {
  readonly internalToken: string;
  readonly workspaceHeaderName: string;
  readonly userHeaderName: string;
  readonly clientSource: ProductId;
}

/**
 * Builds AMR upstream-trust headers (`x-internal-token` + `x-workspace-*` 4-tuple + client source).
 * CRITICAL: NEVER attach `Authorization: Bearer` — AMR's `createAuthenticateRequest`
 * prioritizes Bearer and routes it into the control-key branch instead of internal trust.
 */
export function buildAmrUpstreamHeaders(
  identity: AmrUpstreamIdentity,
  ctx: GatewayCallContext,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    'x-internal-token': identity.internalToken,
    Accept: 'application/json',
    [AMR_CLIENT_SOURCE_HEADER]: identity.clientSource,
  };
  if (ctx.externalWorkspaceId) {
    headers['x-workspace-team-id'] = ctx.externalWorkspaceId;
    headers[identity.workspaceHeaderName] = ctx.externalWorkspaceId;
  }
  if (ctx.amrWorkspaceMemberId) {
    headers['x-workspace-member-id'] = ctx.amrWorkspaceMemberId;
  }
  if (ctx.amrWorkspaceRole) {
    headers['x-workspace-role'] = ctx.amrWorkspaceRole;
  }
  if (ctx.amrWorkspaceLifecycleState) {
    headers['x-workspace-lifecycle-state'] = ctx.amrWorkspaceLifecycleState;
  }
  if (ctx.appUserId && ctx.amrWorkspaceMemberId && ctx.externalWorkspaceId) {
    headers['x-vela-product-app-user-id'] = ctx.appUserId;
  }
  if (ctx.externalUserId) {
    headers[identity.userHeaderName] = ctx.externalUserId;
  }
  return { ...headers, ...extra };
}
