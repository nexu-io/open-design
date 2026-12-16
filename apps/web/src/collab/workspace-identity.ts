import { hostedResourceUrl } from '../platform/hosted-runtime';
import type { WorkspaceCollabContext } from '@open-design/contracts';

// Login status and context arrive independently. Use the context's server marker
// even before login status has settled, so the first click is tab-local too.
export function isBrowserWorkspace(context?: WorkspaceCollabContext | null): boolean {
  return !!context && 'authFlow' in context && context.authFlow === 'browser_oidc';
}

/** Send only the tab's selected principal to cloud APIs. Permissions are server-owned. */
export function workspaceScopeHeaders(
  scope: Pick<WorkspaceCollabContext, 'workspaceId' | 'workspaceMemberId'>,
): Record<string, string> {
  if (!scope.workspaceId.trim() || !scope.workspaceMemberId.trim()) {
    throw new Error('Missing workspace identity');
  }
  return {
    'x-od-workspace-id': scope.workspaceId,
    'x-od-workspace-member-id': scope.workspaceMemberId,
  };
}

/**
 * The complete workspace identity carried by workspace-aware web requests.
 *
 * Keep this helper independent from React hooks and project state so shared
 * catalog modules can use it without creating an import cycle.
 */
export function workspaceProjectHeaders(context: WorkspaceCollabContext): HeadersInit {
  return {
    ...workspaceScopeHeaders(context),
    'x-od-workspace-type': context.workspaceType,
    'x-od-workspace-role': context.role,
    'x-od-workspace-lifecycle-state': context.lifecycleState,
    'x-od-workspace-member-status': context.memberStatus,
    'x-od-workspace-can-share-projects': String(context.permissions.canShareProjects),
    'x-od-workspace-can-write-synced-files': String(context.permissions.canWriteSyncedFiles),
  };
}

/**
 * Browser-owned navigations (iframe/img/a) cannot attach request headers.
 * Preserve the exact authority in the URL for those surfaces; the daemon
 * freshly verifies both values before serving Workspace-owned bytes.
 */
export function workspaceResourceUrl(
  path: string,
  context: WorkspaceCollabContext | null | undefined,
): string {
  path = hostedResourceUrl(path);
  if (!context) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}workspaceId=${encodeURIComponent(context.workspaceId)}`
    + `&workspaceMemberId=${encodeURIComponent(context.workspaceMemberId)}`;
}

/** Append a query fragment without corrupting an already workspace-scoped URL. */
export function appendResourceQuery(path: string, query: string): string {
  if (!query) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${query.replace(/^[?&]+/, '')}`;
}

/**
 * Cache partition matching exactly the fields {@link workspaceProjectHeaders}
 * puts on the wire. Billing fields are intentionally excluded because they do
 * not scope these requests.
 *
 * ⚠️ **This is a cache partition, not an identity.** It includes `role`, and it
 * has to: `role` goes on the wire as `x-od-workspace-role`, so two requests
 * that assert different roles are different requests and may not share a cached
 * answer.
 *
 * That makes it the WRONG tool for asking "are these two contexts the same
 * person?". The project scope fast path deliberately publishes a placeholder
 * `role: 'member'` while the shell publishes the real role, so for an owner or
 * an admin this key differs for one and the same member of one and the same
 * workspace — and a comparison written this way is silently correct for a plain
 * member and silently wrong for everyone above them. Use
 * `isSameWorkspacePrincipal` from `@open-design/contracts` for that question;
 * its docs carry the full rationale and the list of defects this produced.
 */
export function workspaceIdentityCacheKey(
  context: WorkspaceCollabContext | null | undefined,
): string {
  if (!context) return 'none';
  return [
    context.workspaceId,
    context.workspaceType,
    context.workspaceMemberId,
    context.role,
    context.memberStatus,
    context.lifecycleState,
    String(context.permissions?.canShareProjects),
    String(context.permissions?.canWriteSyncedFiles),
  ].join(':');
}

/**
 * Monotonic account boundary, independent from ambient Workspace selection.
 *
 * Lives here rather than in `useWorkspaceContext` so shared catalog modules can
 * partition their caches on it without importing a React hook module — the same
 * reason `workspaceProjectHeaders` lives here. `useWorkspaceContext` re-exports
 * the reader so existing callers are unaffected.
 *
 * A sign-in/sign-out cycle can leave every context field identical while the
 * authority behind them has changed, so any cache keyed only on the context
 * fields would let a post-boundary reader adopt a pre-boundary answer.
 */
let workspaceAccountGeneration = 0;
let workspaceAccountGenerationStamp = 'initial';

export function currentWorkspaceAccountGeneration(): number {
  return workspaceAccountGeneration;
}

export function advanceWorkspaceAccountGeneration(stamp: string): void {
  if (workspaceAccountGenerationStamp === stamp) return;
  workspaceAccountGenerationStamp = stamp;
  workspaceAccountGeneration += 1;
}

export function resetWorkspaceAccountGeneration(): void {
  workspaceAccountGeneration = 0;
  workspaceAccountGenerationStamp = 'initial';
}

/**
 * Cache partition for a Workspace-scoped read: the context fields that go on
 * the wire, plus the account boundary they were captured under.
 *
 * A caller that makes several dependent reads should capture the generation ONCE
 * and pass it to each, so the whole operation is keyed as of one boundary. Left
 * to default, two reads a few hundred ms apart can straddle a boundary and mix a
 * pre-boundary answer into a post-boundary one.
 */
export function workspaceAccountScopedCacheKey(
  context: WorkspaceCollabContext | null | undefined,
  generation: number = currentWorkspaceAccountGeneration(),
): string {
  return `${generation}:${workspaceIdentityCacheKey(context)}`;
}

/**
 * Exact authority for a read-only Workspace resource request. The generation
 * is intentionally part of the identity even when every context field stays
 * unchanged: a newer directory witness must supersede work issued under the
 * older witness.
 */
export interface WorkspaceResourceReadIdentity {
  readonly context: WorkspaceCollabContext;
  readonly generation: string;
}

/**
 * Production Workspace state always publishes `resourceReadIdentity`.
 * Keeping the `undefined` compatibility lane lets older focused test doubles
 * continue to describe a settled verified-context read without making an
 * explicit production `null` fall back to a retained/stale context.
 */
export function resolveWorkspaceResourceReadIdentity(state: {
  context: WorkspaceCollabContext | null;
  resourceReadIdentity?: WorkspaceResourceReadIdentity | null;
}): WorkspaceResourceReadIdentity | null {
  if (state.resourceReadIdentity !== undefined) return state.resourceReadIdentity;
  return state.context
    ? { context: state.context, generation: 'verified-context' }
    : null;
}

/**
 * Preserve callers that already own an explicit project Workspace context.
 * There is no ambient directory generation in this lane, so its stable key is
 * derived only from the explicit context fields.
 */
export function workspaceResourceReadIdentityFromContext(
  context: WorkspaceCollabContext | null | undefined,
): WorkspaceResourceReadIdentity | null {
  return context
    ? {
        context,
        generation: `explicit-context:${workspaceIdentityCacheKey(context)}`,
      }
    : null;
}

export function workspaceResourceReadIdentityKey(
  identity: WorkspaceResourceReadIdentity | null | undefined,
): string {
  return identity
    ? JSON.stringify([identity.generation, workspaceIdentityCacheKey(identity.context)])
    : 'none';
}

export interface WorkspaceResourceScopedRead {
  readonly context: WorkspaceCollabContext | null;
  isStillCurrent(current: WorkspaceResourceReadIdentity | null | undefined): boolean;
}

/** Capture both context and witness generation before starting async work. */
export function beginWorkspaceResourceScopedRead(
  identity: WorkspaceResourceReadIdentity | null | undefined,
): WorkspaceResourceScopedRead {
  const context = identity?.context ?? null;
  const key = workspaceResourceReadIdentityKey(identity);
  return {
    context,
    isStillCurrent: (current) => workspaceResourceReadIdentityKey(current) === key,
  };
}

export interface WorkspaceScopedRead {
  readonly context: WorkspaceCollabContext | null;
  isStillCurrent(current: WorkspaceCollabContext | null | undefined): boolean;
}

export function beginWorkspaceScopedRead(
  context: WorkspaceCollabContext | null | undefined,
): WorkspaceScopedRead {
  const issuedFor = context ?? null;
  const identity = workspaceIdentityCacheKey(issuedFor);
  return {
    context: issuedFor,
    isStillCurrent: (current) => workspaceIdentityCacheKey(current ?? null) === identity,
  };
}
