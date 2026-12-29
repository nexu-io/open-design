import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type {
  DesignMcpCreateTokenRequest, DesignMcpCreateTokenResponse, DesignMcpListTokensRequest,
  DesignMcpListTokensResponse, DesignMcpRevokeTokenRequest, DesignMcpRevokeTokenResponse, DesignMcpToken,
} from '@open-design/contracts';
import type { McpBinding, McpSubject } from '../contracts/external-mcp.js';
import type { Queryable, TransactionalDb } from '../db/types.js';
import { AuthError, digest, randomToken } from './common.js';
import type { DesignAccessRequest, DesignAuthContext } from './design-auth-context.js';
import { createDesignAuthorize, DesignAccessError, validId, type DesignAuthority, type DesignResources } from './design-authorize.js';
import type { BrowserWorkspaceLookup } from './routes.js';
import type { DesignToolHost } from './tools.js';

export interface McpManagerContext {
  browser: BrowserWorkspaceLookup;
  workspaceId: string;
}

export interface McpCredentials {
  create(ctx: McpManagerContext, request: DesignMcpCreateTokenRequest): Promise<DesignMcpCreateTokenResponse>;
  list(ctx: McpManagerContext, request: DesignMcpListTokensRequest): Promise<DesignMcpListTokensResponse>;
  revoke(ctx: McpManagerContext, request: DesignMcpRevokeTokenRequest): Promise<DesignMcpRevokeTokenResponse>;
  authenticate(bearer: string): Promise<McpSubject>;
  resolveCredential: DesignToolHost['resolveCredential'];
  /** Lock and validate the original PAT in the publication transaction. */
  lockForPublication(tx: Queryable, binding: McpBinding<'design_write_entry'>): Promise<void>;
}

type Owner = Omit<McpSubject, 'credentialId' | 'credentialRevision'>;
type Credential = McpSubject & { canWrite: boolean };
type Metadata = Pick<Credential, 'credentialId' | 'projectId' | 'workspaceId' | 'canWrite'> & {
  createdAt: Date; expiresAt: Date; revokedAt: Date | null;
};

const metadata = `credential_id AS "credentialId", project_id AS "projectId", workspace_id AS "workspaceId",
  can_write AS "canWrite", created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"`;
const ownerFilter = `workspace_id = $1 AND project_id = $2 AND workspace_member_id = $3
  AND app_user_id = $4 AND auth_user_id = $5`;
// The migration advances the revision exactly once on first revocation or a binding change.
const revoke = 'UPDATE design_mcp_credentials SET revoked_at = COALESCE(revoked_at, clock_timestamp())';
// V1 issues one secret per ID. A new revision always requires a fresh PAT.
const active = 'credential_revision = 1 AND revoked_at IS NULL AND expires_at > clock_timestamp()';

function token(row: Metadata): DesignMcpToken {
  return {
    credentialId: row.credentialId, workspaceId: row.workspaceId, projectId: row.projectId,
    scopes: row.canWrite ? ['project.read', 'project.write'] : ['project.read'],
    createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

function unauthorized(): never {
  throw new DesignAccessError('UNAUTHORIZED', 'Invalid or expired credential');
}

function invalid(): never {
  throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid credential request');
}

async function safe<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof DesignAccessError) throw new DesignAccessError(error.code, 'Credential check failed');
    throw new DesignAccessError('SERVICE_UNAVAILABLE', 'Credential service unavailable');
  }
}

function scope(owner: Owner, canWrite: boolean) {
  return (request: DesignAccessRequest) => request.workspaceId === owner.workspaceId &&
    request.expectedMemberId === owner.workspaceMemberId &&
    (request.action === 'project.read' || (canWrite && request.action === 'project.write')) &&
    request.projectId === owner.projectId;
}

async function withRevocationLock<T>(db: TransactionalDb, fn: (tx: Queryable) => Promise<T>) {
  return db.withTransaction(async tx => {
    await tx.query("SET LOCAL lock_timeout = '3s'");
    return fn(tx);
  });
}

// The resolver has no tx argument. Scope reads to the current runtime transaction and flush
// revocations only after its client is released, including on rollback. Never cache grants.
const transactions = new AsyncLocalStorage<{
  db: TransactionalDb; tx: Queryable; pending: Set<string>; active: boolean;
}>();

async function invalidate(db: TransactionalDb, id: string) {
  await withRevocationLock(db, tx => tx.query(`${revoke} WHERE credential_id = $1 AND ${active}`, [id]))
    .catch(() => console.warn('MCP credential revocation needs reconciliation'));
}

export function withMcpRevocations(db: TransactionalDb): TransactionalDb {
  return {
    query: db.query.bind(db),
    async withTransaction(fn) {
      const pending = new Set<string>();
      try {
        return await db.withTransaction(async tx => {
          const state = { db, tx, pending, active: true };
          try {
            return await transactions.run(state, fn, tx);
          } finally {
            state.active = false;
          }
        });
      } finally {
        for (const id of pending) await invalidate(db, id);
      }
    },
  };
}

/** Only confirmed removals invalidate all of a member's credentials. */
export async function revokeMemberCredentials(db: TransactionalDb, workspaceId: string, memberId: string, appUserId: string) {
  await withRevocationLock(db, tx => tx.query(`${revoke} WHERE credential_id IN (
    SELECT credential_id FROM design_mcp_credentials WHERE workspace_id = $1 AND workspace_member_id = $2
      AND app_user_id = $3 AND revoked_at IS NULL AND expires_at > clock_timestamp()
    ORDER BY credential_id FOR UPDATE
  )`, [workspaceId, memberId, appUserId]));
}

export function createMcpCredentials({ db, authority, resources }: {
  db: TransactionalDb; authority: DesignAuthority; resources: DesignResources;
}): McpCredentials {
  async function manager({ browser, workspaceId }: McpManagerContext, projectId: string) {
    if (!validId(workspaceId) || !validId(projectId)) invalid();
    if (typeof browser !== 'function') unauthorized();
    const { authUserId, appUserId, workspace } = await browser(workspaceId).catch(error => {
      if (error instanceof AuthError && error.status === 401) unauthorized();
      if (error instanceof AuthError && error.status === 403) {
        throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Membership required');
      }
      throw new DesignAccessError('AUTH_UNAVAILABLE', 'Membership unavailable');
    });
    if (!validId(authUserId) || !validId(appUserId)) unauthorized();
    if (workspace?.workspaceId !== workspaceId || !validId(workspace.workspaceMemberId) ||
        !['active', 'billing_past_due', 'locked'].includes(workspace.lifecycleState)) {
      throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Membership required');
    }
    const { workspaceMemberId } = workspace;
    const { rows } = await db.query(`SELECT 1 FROM design_projects WHERE workspace_id = $1 AND project_id = $2
      AND owner_member_id = $3 AND owner_app_user_id = $4 AND deleted_at IS NULL`,
    [workspaceId, projectId, workspaceMemberId, appUserId]);
    if (!rows.length) {
      throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
    }
    return { authUserId, appUserId, workspaceId, workspaceMemberId, projectId };
  }

  function authorize(owner: Owner, canWrite: boolean, action: 'project.read' | 'project.write') {
    const { authUserId, appUserId, workspaceId, workspaceMemberId, projectId } = owner;
    return createDesignAuthorize({ authUserId, appUserId, workspaceId, allows: scope(owner, canWrite) },
      authority, resources)({ action, projectId, workspaceId, expectedMemberId: workspaceMemberId });
  }

  async function live(filter: 'token_sha256 = $1' | 'credential_id = $1 AND workspace_id = $2', params: string[]) {
    const state = transactions.getStore();
    const current = state?.active && state.db === db ? state : undefined;
    const reader = current?.tx ?? db;
    const { rows: [row] } = await reader.query<Credential>(`SELECT credential_id AS "credentialId",
      credential_revision AS "credentialRevision", auth_user_id AS "authUserId", app_user_id AS "appUserId",
      workspace_id AS "workspaceId", workspace_member_id AS "workspaceMemberId", project_id AS "projectId",
      can_write AS "canWrite" FROM design_mcp_credentials WHERE ${filter} AND ${active}`, params);
    if (!row || current?.pending.has(row.credentialId)) return null;
    const { authUserId, appUserId, workspaceId, workspaceMemberId } = row;
    const revokeAfterDenial = () => {
      if (current?.active) current.pending.add(row.credentialId);
      else return invalidate(db, row.credentialId);
    };
    let member: DesignAuthContext;
    try {
      member = await authority.membership({ authUserId, appUserId, workspaceId, allows: scope(row, row.canWrite) }, workspaceId);
    } catch (error) {
      if (error instanceof DesignAccessError && [401, 403, 404].includes(error.status)) await revokeAfterDenial();
      throw error;
    }
    if (member.workspaceId !== workspaceId || member.appUserId !== appUserId || !validId(member.workspaceMemberId)) {
      throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Workspace identity mismatch');
    }
    if (member.workspaceMemberId !== workspaceMemberId) {
      await revokeAfterDenial();
      throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Original membership required');
    }
    // Recheck expiry after AMR. A missing original project and a changed owner both deny
    // access, but only deletion or a workspace move invalidates the project binding.
    const { rows: [project] } = await reader.query<{ present: boolean; owned: boolean; editable: boolean }>(`
      SELECT p.project_id IS NOT NULL AS present, p.project_mode = 'editable' AS editable,
        p.owner_member_id = c.workspace_member_id AND p.owner_app_user_id = c.app_user_id AS owned
      FROM design_mcp_credentials c LEFT JOIN design_projects p ON p.workspace_id = c.workspace_id
        AND p.project_id = c.project_id AND p.deleted_at IS NULL
      WHERE credential_id = $1 AND ${active}`, [row.credentialId]);
    if (!project) return null;
    if (!project.present || !project.owned) {
      if (project.present === false) await revokeAfterDenial();
      throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
    }
    return { row, editable: project.editable, access: member.effectiveWriteAccess };
  }

  return {
    create: (ctx, { projectId, scopes }) => safe(async () => {
      if (!Array.isArray(scopes) || scopes[0] !== 'project.read' ||
          !(scopes.length === 1 || (scopes.length === 2 && scopes[1] === 'project.write'))) invalid();
      const canWrite = scopes.length === 2;
      const owner = await manager(ctx, projectId);
      await authorize(owner, canWrite, 'project.read');
      if (canWrite) await authorize(owner, true, 'project.write');
      const bearer = 'od_mcp_' + randomToken();
      const { rows: [row] } = await db.query<Metadata>(`INSERT INTO design_mcp_credentials
        (workspace_id, project_id, workspace_member_id, app_user_id, auth_user_id, credential_id, token_sha256, can_write)
        SELECT workspace_id, project_id, owner_member_id, owner_app_user_id, $5, $6, $7, $8 FROM design_projects
        WHERE workspace_id = $1 AND project_id = $2 AND owner_member_id = $3 AND owner_app_user_id = $4
          AND deleted_at IS NULL AND (NOT $8 OR project_mode = 'editable') RETURNING ${metadata}`,
      [owner.workspaceId, projectId, owner.workspaceMemberId, owner.appUserId, owner.authUserId,
        randomUUID(), digest(bearer), canWrite]);
      if (!row) throw new DesignAccessError('PROJECT_NOT_FOUND', 'Project not found');
      return { token: token(row), bearer };
    }),

    list: (ctx, { projectId }) => safe(async () => {
      const owner = await manager(ctx, projectId);
      const { rows } = await db.query<Metadata>(`SELECT ${metadata} FROM design_mcp_credentials
        WHERE ${ownerFilter} ORDER BY created_at DESC, credential_id`,
      [owner.workspaceId, projectId, owner.workspaceMemberId, owner.appUserId, owner.authUserId]);
      return { tokens: rows.map(token) };
    }),

    revoke: (ctx, { projectId, credentialId }) => safe(async () => {
      if (!validId(credentialId)) invalid();
      const owner = await manager(ctx, projectId);
      return withRevocationLock(db, async tx => {
        const { rows: [row] } = await tx.query<Metadata>(`${revoke}
          WHERE ${ownerFilter} AND credential_id = $6 RETURNING ${metadata}`,
        [owner.workspaceId, projectId, owner.workspaceMemberId, owner.appUserId, owner.authUserId, credentialId]);
        if (!row?.revokedAt) throw new DesignAccessError('NOT_FOUND', 'Credential not found');
        return { token: { ...token(row), revokedAt: row.revokedAt.toISOString() } };
      });
    }),

    authenticate: bearer => safe(async () => {
      if (typeof bearer !== 'string' || !/^od_mcp_[\w-]{43}$/.test(bearer)) unauthorized();
      const match = await live('token_sha256 = $1', [digest(bearer)]);
      if (!match) unauthorized();
      const { canWrite: _, ...subject } = match.row;
      return subject;
    }),

    resolveCredential: (id, workspaceId, kind) => safe(async () => {
      if (kind !== 'mcp' || !validId(id) || !validId(workspaceId)) return null;
      const match = await live('credential_id = $1 AND workspace_id = $2', [id, workspaceId]);
      if (!match) return null;
      const { row, editable, access } = match;
      const permitted = scope(row, row.canWrite);
      function allows(request: DesignAccessRequest) {
        if (!permitted(request)) return false;
        if (request.action === 'project.read') return true;
        if (access === 'unknown') throw new DesignAccessError('AUTH_UNAVAILABLE', 'Write access unavailable');
        return editable && access === 'writable';
      }
      return {
        credentialKind: 'mcp' as const, credentialId: id, credentialRevision: row.credentialRevision,
        authUserId: row.authUserId, appUserId: row.appUserId, workspaceId, allows,
        allowsTool: (source, tool, request) => source === 'mcp' && allows(request) &&
          (request.action === 'project.write' ? tool === 'design_write_entry'
            : tool === 'design_get_state' || tool === 'design_read_entry'),
      };
    }),

    lockForPublication: (tx, binding) => safe(async () => {
      const { credentialId, credentialRevision, authUserId, appUserId, workspaceId, workspaceMemberId, projectId } = binding;
      if (binding.source !== 'mcp' || binding.credentialKind !== 'mcp' || binding.tool !== 'design_write_entry' ||
          binding.action !== 'project.write') throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Write tool required');
      if (![credentialId, credentialRevision, authUserId, appUserId, workspaceId, workspaceMemberId, projectId]
        .every(validId)) unauthorized();
      const state = transactions.getStore();
      if (state?.active && state.db === db && state.pending.has(credentialId)) unauthorized();
      // Append sets the transaction timeout before locking the project, request and finally the PAT.
      // Evaluate the volatile clock outside the locking subquery, after any wait for a competing revoke.
      const { rows: [row] } = await tx.query<{ can_write: boolean }>(`WITH locked AS MATERIALIZED (
        SELECT can_write, credential_revision, revoked_at, expires_at FROM design_mcp_credentials
        WHERE ${ownerFilter} AND credential_id = $6 FOR UPDATE
      ) SELECT can_write FROM locked WHERE credential_revision::text = $7 AND ${active}`,
      [workspaceId, projectId, workspaceMemberId, appUserId, authUserId, credentialId, credentialRevision]);
      if (!row) unauthorized();
      if (row.can_write !== true) throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Write scope required');
    }),
  };
}
