import { createHash } from 'node:crypto';
import { CloudError } from '../contracts/errors.js';
import type { Queryable } from '../db/types.js';
import { livePlatformIdentity, type CheckPlatformSource } from './platform-session.js';
import { liveBrowserIdentity, type Session } from './session.js';
import type { DesignAuthContext, DesignBillingScope } from './design-auth-context.js';
import {
  createDesignAuthorize, DesignAccessError, validId, type DesignAuthority, type DesignPrincipal, type DesignResources,
} from './design-authorize.js';
import { isDesignPilotGrantId, serializeMedia, type DesignMediaInput, type DesignMetering, type DesignPilotGrant } from './metering.js';
import { createDesignRevocation } from './revocation.js';

interface CredentialRef {
  readonly credentialKind: 'session' | 'mcp';
  /** A server-side reference to the credential, never a cookie or bearer token. */
  readonly credentialId: string;
  readonly credentialRevision: string;
}

export type DesignPilotCredential = DesignPrincipal & CredentialRef;

export interface DesignPilotOperation {
  readonly action: 'pilot.start' | 'media.generate';
  readonly workspaceId: string;
  /** Explicit null only for a new, unbound operation. */
  readonly projectId: string | null;
  readonly requestId: string;
}

/** Persist once per operation in trusted server storage. Never accept a binding from a client. */
export interface DesignPilotBinding extends DesignPilotOperation, DesignBillingScope, CredentialRef {
  readonly authUserId: string;
  readonly mediaFingerprint?: string;
}

/** The grant contains a bearer token. Seal this record separately from the conversation. */
export interface DesignPilotLease {
  readonly binding: DesignPilotBinding;
  readonly grant: DesignPilotGrant;
}

export interface DesignPilotOptions {
  authority: DesignAuthority;
  resources: DesignResources;
  metering: DesignMetering;
  /** Load a live, non-revoked credential for this exact workspace, independent of the active tab. */
  resolveCredential(credentialId: string, workspaceId: string,
    kind: CredentialRef['credentialKind']): Promise<DesignPilotCredential | null>;
}

type BrowserIdentity = Pick<Session, 'id' | 'authUserId' | 'appUserId' | 'credentialRevision'>;

/** Live liveness check against `opengame-api` (Contract 1 Mode A). Returns true iff active & non-revoked. */
export type CheckOpenGameSession = (sessionId: string) => Promise<boolean>;

/**
 * Server-side continuation lookup for unified `opengame:` browser sessions.
 * Fail-closed: requires a live `opengame-api` session check and a single non-invalidated
 * server-persisted identity row in `design_pilot_runs` matching `<rawSessionId>:<appUserId>`.
 * Never falls through to standalone `design_auth_sessions`.
 */
export async function liveOpenGameIdentity(
  db: Queryable,
  id: string,
  workspaceId: string,
  checkOpenGameSession?: CheckOpenGameSession,
): Promise<BrowserIdentity | null> {
  if (!checkOpenGameSession || !id.startsWith('opengame:') || !validId(workspaceId)) return null;
  const rawSessionId = id.slice('opengame:'.length);
  if (!validId(rawSessionId)) return null;
  if (await checkOpenGameSession(id) !== true) return null;
  const { rows } = await db.query<BrowserIdentity>(
    `SELECT DISTINCT credential_id AS id, auth_user_id AS "authUserId",
       app_user_id AS "appUserId", credential_revision AS "credentialRevision"
       FROM design_pilot_runs
      WHERE credential_kind = 'session' AND credential_id = $1
        AND workspace_id = $2 AND invalidated = FALSE
      LIMIT 2`,
    [id, workspaceId],
  );
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  if (row.id !== id || row.credentialRevision !== `${rawSessionId}:${row.appUserId}`) return null;
  return row;
}

function browserPrincipal(session: BrowserIdentity, workspaceId: string): DesignPilotCredential {
  return {
    authUserId: session.authUserId, appUserId: session.appUserId, workspaceId,
    credentialKind: 'session', credentialId: session.id, credentialRevision: session.credentialRevision,
    allows: request => request.workspaceId === workspaceId &&
      (request.action === 'pilot.start' || request.action === 'media.generate'),
  };
}

/** Only call with a session authenticated by Sessions.read(cookie), never a client-supplied ID. */
export function browserPilotCredential(session: Session, workspaceId: string): DesignPilotCredential {
  return browserPrincipal(session, workspaceId);
}

/** Server-side continuation lookup only. Do not use this to authenticate browser requests or MCP. */
export function createBrowserPilotResolver(
  db: Queryable,
  checkPlatform?: CheckPlatformSource,
  checkOpenGameSession?: CheckOpenGameSession,
): DesignPilotOptions['resolveCredential'] {
  return async (id, workspaceId, kind) => {
    if (kind !== 'session' || !validId(id) || !validId(workspaceId)) return null;
    if (id.startsWith('platform:')) {
      const session = await livePlatformIdentity(db, id, workspaceId, checkPlatform, true);
      if (!session) return null;
      const actor = browserPrincipal(session, workspaceId);
      return { ...actor, allows: request => actor.allows(request) && request.expectedMemberId === session.workspaceMemberId };
    }
    if (id.startsWith('opengame:')) {
      const session = await liveOpenGameIdentity(db, id, workspaceId, checkOpenGameSession);
      return session ? browserPrincipal(session, workspaceId) : null;
    }
    const session = await liveBrowserIdentity(db, id);
    return session ? browserPrincipal(session, workspaceId) : null;
  };
}

function assertOperation(input: DesignPilotOperation, action = input.action) {
  if ((input.action !== 'pilot.start' && input.action !== 'media.generate') || input.action !== action ||
      !validId(input.workspaceId) || !validId(input.requestId) ||
      (input.projectId !== null && !validId(input.projectId))) {
    throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid metered operation');
  }
}

// AMR scopes idempotency by endpoint and fingerprints the raw request body.
function mediaFingerprint({ operation, body }: ReturnType<typeof serializeMedia>) {
  return createHash('sha256').update(operation).update('\0').update(body).digest('hex');
}

function sameScope(a: DesignBillingScope, b: DesignBillingScope) {
  return a.appUserId === b.appUserId && a.workspaceId === b.workspaceId &&
    a.workspaceMemberId === b.workspaceMemberId && a.requestId === b.requestId;
}

function matchesGrant(binding: DesignPilotBinding, grant: DesignPilotGrant) {
  return isDesignPilotGrantId(grant.id) && grant.actor === binding.appUserId && grant.workspace === binding.workspaceId &&
    sameScope(grant.scope, binding);
}

function assertLease(binding: DesignPilotBinding, lease: DesignPilotLease) {
  assertOperation(binding, 'pilot.start');
  const original = lease.binding;
  if (!sameScope(original, binding) || original.authUserId !== binding.authUserId ||
      original.action !== binding.action || original.projectId !== binding.projectId ||
      original.credentialKind !== binding.credentialKind || original.credentialId !== binding.credentialId ||
      original.credentialRevision !== binding.credentialRevision ||
      !matchesGrant(binding, lease.grant)) {
    throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Pilot lease binding changed');
  }
}

function credentialRef(actor: CredentialRef & { authUserId: string; appUserId: string }) {
  const { authUserId, appUserId, credentialKind, credentialId, credentialRevision } = actor;
  if ((credentialKind !== 'session' && credentialKind !== 'mcp') ||
      ![authUserId, appUserId, credentialId, credentialRevision].every(validId)) {
    throw new DesignAccessError('UNAUTHORIZED', 'Missing Pilot credential binding');
  }
  return { authUserId, appUserId, credentialKind, credentialId, credentialRevision };
}

export function createDesignPilot({ authority, resources, resolveCredential, metering }: DesignPilotOptions) {
  async function authorize(actor: DesignPilotCredential, operation: DesignPilotOperation, expectedMemberId?: string) {
    const { action, workspaceId, projectId, requestId } = operation;
    const grant = await createDesignAuthorize(actor, authority, resources)({
      action, workspaceId, projectId, requestId, ...(expectedMemberId !== undefined && { expectedMemberId }),
    });
    if (!grant.billing) throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Missing billing scope');
    return { context: grant.context, scope: Object.freeze(grant.billing) };
  }

  /** Authenticate and authorize at submission before persisting any queued work. */
  async function prepare(actor: DesignPilotCredential, operation: DesignPilotOperation,
    mediaInput?: DesignMediaInput): Promise<DesignPilotBinding> {
    assertOperation(operation);
    const ref = credentialRef(actor);
    const { action, projectId } = operation;
    if ((action === 'media.generate') !== Boolean(mediaInput)) {
      throw new DesignAccessError('INVALID_ARGUMENT', 'Media input must match the operation');
    }
    const fingerprint = mediaInput && mediaFingerprint(serializeMedia(mediaInput));
    const { scope } = await authorize(actor, operation);
    return Object.freeze({ ...ref, ...scope, action, projectId, ...(fingerprint && { mediaFingerprint: fingerprint }) });
  }

  async function recheck(binding: DesignPilotBinding): Promise<{ context: DesignAuthContext; scope: DesignBillingScope }> {
    assertOperation(binding);
    credentialRef(binding);
    if (!validId(binding.workspaceMemberId)) {
      throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Missing original membership');
    }
    const actor = await resolveCredential(binding.credentialId, binding.workspaceId, binding.credentialKind);
    if (!actor || actor.credentialKind !== binding.credentialKind || actor.credentialId !== binding.credentialId ||
        actor.credentialRevision !== binding.credentialRevision ||
        actor.authUserId !== binding.authUserId || actor.appUserId !== binding.appUserId) {
      throw new DesignAccessError('UNAUTHORIZED', 'Pilot credential expired or changed');
    }
    return authorize(actor, binding, binding.workspaceMemberId);
  }

  async function check(binding: DesignPilotBinding) {
    return (await recheck({ ...binding })).scope;
  }

  async function revoke(lease: DesignPilotLease) {
    assertLease(lease.binding, lease);
    await metering.revokePilotGrant(lease.grant);
  }

  // A removal can race the AMR round trip. Never release a late grant to the worker.
  async function acquire(input: DesignPilotBinding, previous?: DesignPilotLease): Promise<DesignPilotLease> {
    const binding = Object.freeze({ ...input });
    assertOperation(binding, 'pilot.start');
    if (previous) assertLease(binding, previous);
    const scope = await check(binding);
    const grant = previous
      ? await metering.renewPilotGrant(scope, previous.grant)
      : await metering.issuePilotGrant(scope);
    try {
      if (!matchesGrant(binding, grant) || (previous && previous.grant.id !== grant.id)) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Unexpected Pilot grant');
      }
      await check(binding);
      return Object.freeze({ binding, grant });
    } catch (error) {
      if (isDesignPilotGrantId(grant.id)) await metering.revokePilotGrant(grant);
      throw error;
    }
  }

  async function renew(binding: DesignPilotBinding, lease: DesignPilotLease) {
    if (!lease) throw new DesignAccessError('UNAUTHORIZED', 'Original Pilot lease required');
    return acquire(binding, lease);
  }

  /** Retransmit the original input with the original request ID. Never issue a second grant on retry. */
  async function retry(binding: DesignPilotBinding, lease: DesignPilotLease) {
    assertLease(binding, lease);
    await check(binding);
    if (!(Date.parse(lease.grant.expires) > Date.now())) {
      throw new DesignAccessError('UNAUTHORIZED', 'Pilot grant expired');
    }
    return lease;
  }

  async function media(input: DesignPilotBinding, mediaInput: DesignMediaInput) {
    const binding = Object.freeze({ ...input });
    assertOperation(binding, 'media.generate');
    const wire = serializeMedia(mediaInput);
    if (binding.mediaFingerprint !== mediaFingerprint(wire)) {
      throw new CloudError('CONFLICT', 'Media request changed');
    }
    const { context, scope } = await recheck(binding);
    const actor = { ...context, authUserId: binding.authUserId };
    return metering.submitMedia(scope, actor, wire.input, async () => {
      const current = await recheck(binding);
      if (current.context.role !== actor.role) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Media role changed before retry');
      }
      return current.scope;
    });
  }

  return {
    prepare, check, issue: (binding: DesignPilotBinding) => acquire(binding),
    renew, restore: renew, takeover: renew, retry, revoke, media,
    revocation: createDesignRevocation<DesignPilotBinding>({ check }),
  };
}
