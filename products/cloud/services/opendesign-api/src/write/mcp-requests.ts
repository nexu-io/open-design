import { createHash } from 'node:crypto';
import type { DesignMcpErrorCode, DesignMcpWriteInput, DesignMcpWriteResult } from '@open-design/contracts';
import { CloudError } from '../contracts/errors.js';
import { ExternalMcpError, type McpBinding } from '../contracts/external-mcp.js';
import { validId } from '../auth/design-authorize.js';
import { busy, clock, lockedProject, pending, request, type RequestRow } from '../db/mcp-requests.js';
import type { DesignVersionRecord, Queryable, TransactionalDb } from '../db/types.js';
import { parseShelfDigest } from '../shelf/digest.js';
import type { DesignBackendMetrics } from '../observability/metrics.js';

export type McpWriteBinding = McpBinding<'design_write_entry'>;

export interface McpRequestLease {
  readonly binding: McpWriteBinding;
  readonly requestId: string;
  readonly key: string;
  readonly expectedRevision: string;
  readonly payloadSha256: string;
  readonly generation: string;
  readonly expiresAt: Date;
}

export type McpClaim =
  | { state: 'acquired' | 'recovering'; lease: McpRequestLease }
  | { state: 'completed'; result: DesignMcpWriteResult & { idempotentReplay: true } };

export type McpFailureEvidence = { code: DesignMcpErrorCode } & (
  | { outcome: 'not_applied' }
  | { outcome: 'unknown' }
  | { outcome: 'committed'; shelfRevision: string }
);

export interface McpRequests {
  /** Short, independent transaction. Authenticate before looking up a request. */
  claim(binding: McpWriteBinding, input: Readonly<DesignMcpWriteInput>): Promise<McpClaim>;
  /** Recheck the generation under the project lock, including immediately before dispatch. */
  assertHeld(tx: Queryable, lease: McpRequestLease): Promise<void>;
  complete(tx: Queryable, lease: McpRequestLease, result: DesignMcpWriteResult): Promise<void>;
  /** After rollback, preserve any existing success and fence an uncertain Shelf head. */
  fail(lease: McpRequestLease, evidence: McpFailureEvidence): Promise<void>;
  /** For all writers. Only the matching live holder may resume a pending project. */
  assertWritable(tx: Queryable, projectId: string, lease?: McpRequestLease): Promise<void>;
}

const prefix = 'mcp-v1-';
const leaseMs = 60_000;

function validRevision(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

function digest(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function conflict(): never {
  throw new ExternalMcpError({ error: {
    code: 'REQUEST_CONFLICT', message: 'Request identity conflict', retryable: false,
  } });
}

export function reconcile(): never {
  throw new ExternalMcpError({ error: {
    code: 'RECONCILIATION_REQUIRED', message: 'Project write requires reconciliation', retryable: false,
  } });
}

function writeBinding(b: McpWriteBinding) {
  return b.source === 'mcp' && b.credentialKind === 'mcp' && b.tool === 'design_write_entry' &&
    b.action === 'project.write' && [b.credentialId, b.credentialRevision, b.authUserId, b.appUserId,
      b.workspaceId, b.workspaceMemberId, b.projectId].every(validId);
}

function matches(row: RequestRow, id: Omit<McpRequestLease, 'generation' | 'expiresAt'>) {
  const b = id.binding;
  return writeBinding(b) && row.project_id === b.projectId && row.request_key === id.key &&
    row.request_id === id.requestId && row.payload_sha256 === id.payloadSha256 &&
    row.expected_revision === id.expectedRevision && row.credential_id === b.credentialId &&
    row.credential_revision === b.credentialRevision && row.auth_user_id === b.authUserId &&
    row.app_user_id === b.appUserId && row.workspace_id === b.workspaceId &&
    row.workspace_member_id === b.workspaceMemberId;
}

function executing(row: RequestRow) {
  return row.state === 'acquired' || row.state === 'recovering';
}

async function held(tx: Queryable, lease: McpRequestLease, publishing = false) {
  const row = await request(tx, lease.binding.projectId, lease.key);
  if (!row || !executing(row) || !matches(row, lease) || row.generation !== lease.generation ||
      row.expires_at.getTime() !== lease.expiresAt.getTime()) reconcile();
  if (!publishing) {
    // B already holds the project lock. Recheck the exact target pinned at claim.
    const project = await tx.query(`SELECT 1 FROM design_projects WHERE project_id=$1 AND workspace_id=$2
      AND owner_app_user_id=$3 AND owner_member_id=$4 AND shelf_project_id=$5 AND entry_path=$6
      AND head_revision=$7 AND current_version_id IS NOT DISTINCT FROM $8
      AND deleted_at IS NULL AND project_mode='editable'`, [row.project_id, row.workspace_id, row.app_user_id,
      row.workspace_member_id, row.shelf_project_id, row.entry_path, row.expected_revision, row.base_version_id]);
    if (!project.rows.length) reconcile();
  }
  if (!(row.expires_at > await clock(tx))) reconcile();
  return row;
}

async function assertWritable(tx: Queryable, projectId: string, lease?: McpRequestLease) {
  if (lease) {
    if (lease.binding.projectId !== projectId) reconcile();
    // The partial unique index makes an executing lease the sole possible fence.
    await held(tx, lease);
    return;
  }
  const row = await pending(tx, projectId);
  if (!row) return;
  if (executing(row) && row.expires_at > await clock(tx)) busy();
  reconcile();
}

export function lostAuthority(row: RequestRow) {
  return ['UNAUTHORIZED', 'FORBIDDEN', 'WORKSPACE_FORBIDDEN', 'INSUFFICIENT_SCOPE', 'PROJECT_NOT_FOUND']
    .includes(row.failure_code ?? '');
}

function recoveryDeadline(row: RequestRow, now: Date) {
  // Expiry alone proves nothing about a POST. A verified receipt must still be
  // protected against eviction and successor writes for the entire recovery.
  if (row.verified_generation !== row.generation || !row.replay_until || !(row.replay_until > now) ||
      row.verified_head !== String(BigInt(row.expected_revision) + 1n) ||
      (row.shelf_revision !== null && row.shelf_revision !== row.verified_head) ||
      lostAuthority(row)) reconcile();
  return new Date(Math.min(now.getTime() + leaseMs, row.replay_until.getTime()));
}

export function createMcpRequests(db: TransactionalDb, metrics?: DesignBackendMetrics): McpRequests {
  return {
    // B authenticates before claim and rechecks before returning any replay.
    async claim(original, { requestId, expectedRevision, path, content }) {
      const binding = Object.freeze({ ...original });
      if (!writeBinding(binding)) throw new CloudError('UNAUTHORIZED', 'Invalid write binding');
      if (typeof requestId !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId) ||
          !validRevision(expectedRevision) || typeof content !== 'string' || !content) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid entry write');
      }
      const bytes = Buffer.byteLength(content);
      if (bytes > 262144) throw new CloudError('PAYLOAD_TOO_LARGE', 'Entry too large');
      const { projectId } = binding;
      const key = prefix + digest(JSON.stringify(['v1', projectId, requestId]));
      const payloadSha256 = digest(JSON.stringify([binding.tool, expectedRevision, path, content]));
      const id = { binding, requestId, key, expectedRevision, payloadSha256 };
      return lockedProject<McpClaim>(db, projectId, async (tx, project) => {
        const owner = project?.owner_app_user_id === binding.appUserId &&
          project.owner_member_id === binding.workspaceMemberId;
        if (!project || project.deleted_at || project.workspace_id !== binding.workspaceId ||
            (!owner && project.visibility === 'private')) {
          throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
        }
        if (!owner || project.project_mode !== 'editable') throw new CloudError('FORBIDDEN', 'Project is not writable');

        const row = await request(tx, projectId, key);
        if (row && (row.state === 'quarantined' || !matches(row, id))) conflict();
        if (row?.state === 'completed') {
          return { state: 'completed', result: {
            projectId, requestId, versionId: row.design_version_id!, revision: row.shelf_revision!, idempotentReplay: true,
          } };
        }

        const recovering = row !== undefined && row.state !== 'not_applied';
        if (!recovering) await assertWritable(tx, projectId);
        const now = await clock(tx);
        if (row && executing(row) && row.expires_at > now) busy();
        if (project.head_revision !== expectedRevision || (row && (row.base_version_id !== project.current_version_id ||
            row.shelf_project_id !== project.shelf_project_id))) {
          if (recovering) reconcile();
          throw new CloudError('REVISION_CONFLICT', 'Project revision changed');
        }
        // A reserved key may already exist in history from before migration 0009.
        // A successor requires reconciliation even if it also uses the reserved key.
        const prior = await tx.query<Pick<DesignVersionRecord, 'shelf_revision'>>(`SELECT shelf_revision
          FROM design_project_versions WHERE project_id=$1 AND (request_id=$2 OR shelf_revision>$3)
          ORDER BY shelf_revision DESC LIMIT 1`, [projectId, key, expectedRevision]);
        if (prior.rows.length) {
          if (recovering || BigInt(prior.rows[0]!.shelf_revision) > BigInt(expectedRevision)) reconcile();
          conflict();
        }
        if (path !== project.entry_path) throw new CloudError('INVALID_ARGUMENT', 'Invalid entry path');
        const state = recovering ? 'recovering' : 'acquired';
        const expiresAt = recovering ? recoveryDeadline(row, now) : new Date(now.getTime() + leaseMs);
        const { rows } = row
          ? await tx.query<RequestRow>(`UPDATE design_mcp_requests SET generation=generation+1, state=$4,
              expires_at=$5, failure_code=NULL, updated_at=clock_timestamp(), verified_key=NULL, verified_payload=NULL,
              verified_head=NULL, verified_generation=NULL, replay_until=NULL
              WHERE project_id=$1 AND request_key=$2 AND generation=$3 AND state=$6
              AND (state NOT IN ('acquired','recovering') OR expires_at <= clock_timestamp())
              AND (state='not_applied' OR replay_until > clock_timestamp()) RETURNING *`,
            [projectId, key, row.generation, state, expiresAt, row.state])
          : await tx.query<RequestRow>(`INSERT INTO design_mcp_requests
              (project_id,request_key,request_id,credential_id,credential_revision,auth_user_id,app_user_id,
               workspace_id,workspace_member_id,shelf_project_id,expected_revision,base_version_id,payload_sha256,
               entry_sha256,entry_bytes,state,expires_at,design_revision,design_version_id,entry_path)
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'acquired',$16,$11,$12,$17) RETURNING *`,
            [projectId, key, requestId, binding.credentialId, binding.credentialRevision, binding.authUserId,
              binding.appUserId, binding.workspaceId, binding.workspaceMemberId, project.shelf_project_id,
              expectedRevision, project.current_version_id, payloadSha256, digest(content), bytes, expiresAt, path]);
        if (!rows[0]) reconcile();
        return { state, lease: Object.freeze({ ...id, generation: rows[0].generation, expiresAt: rows[0].expires_at }) };
      });
    },
    assertWritable,
    async assertHeld(tx, lease) { await held(tx, lease); },

    async complete(tx, lease, result) {
      const { projectId, requestId, versionId, revision, idempotentReplay } = result;
      if (projectId !== lease.binding.projectId || requestId !== lease.requestId || idempotentReplay !== false ||
          revision !== String(BigInt(lease.expectedRevision) + 1n)) reconcile();
      const row = await held(tx, lease, true);
      // Only the version B inserted under this project's lock can be a receipt.
      const { rows } = await tx.query<Pick<DesignVersionRecord, 'files_manifest'> & { entry_path: string }>(`
        SELECT v.files_manifest, p.entry_path FROM design_project_versions v
        JOIN design_projects p ON p.project_id=v.project_id AND p.current_version_id=v.version_id
        WHERE p.project_id=$1 AND v.version_id=$2 AND v.request_id=$3 AND v.source='agent'
          AND v.shelf_revision=$4 AND p.head_revision=v.shelf_revision AND p.shelf_project_id=$5
          AND v.created_by_app_user_id=$6 AND v.created_by_member_id=$7 AND p.workspace_id=$8
          AND p.owner_app_user_id=$6 AND p.owner_member_id=$7 AND p.deleted_at IS NULL AND p.project_mode='editable'`,
      [projectId, versionId, lease.key, revision, row.shelf_project_id, row.app_user_id,
        row.workspace_member_id, row.workspace_id]);
      const receipt = rows[0];
      const entries = receipt?.files_manifest.filter(file => file.path === receipt.entry_path);
      if (receipt?.entry_path !== row.entry_path || entries?.length !== 1 ||
          parseShelfDigest(entries[0]!.blobSha256) !== row.entry_sha256 ||
          entries[0]!.sizeBytes !== row.entry_bytes) reconcile();
      const saved = await tx.query(`UPDATE design_mcp_requests SET state='completed', design_revision=$4,
        design_version_id=$5, shelf_revision=$4, failure_code=NULL, updated_at=clock_timestamp(),
        verified_key=NULL, verified_payload=NULL, verified_generation=NULL, verified_head=NULL, replay_until=NULL
        WHERE project_id=$1 AND request_key=$2 AND generation=$3 AND state IN ('acquired','recovering')
        AND expires_at > clock_timestamp()`, [projectId, lease.key, lease.generation, revision, versionId]);
      if (saved.rowCount !== 1) reconcile();
    },

    async fail(lease, evidence) {
      const { outcome, code } = evidence;
      const shelfRevision = outcome === 'committed' ? evidence.shelfRevision : undefined;
      if (outcome === 'committed' && (!validRevision(shelfRevision) || shelfRevision === '0')) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid Shelf revision');
      }
      const { projectId } = lease.binding;
      const reconciled = await lockedProject<{
        reason: 'lost_authority' | 'reconciliation_required';
        state: 'committed' | 'unknown';
      } | null>(db, projectId, async (tx, project) => {
        const row = await request(tx, projectId, lease.key);
        if (!project || !row || !executing(row) || !matches(row, lease) || row.generation !== lease.generation ||
            row.expires_at.getTime() !== lease.expiresAt.getTime()) return null;
        // A recovery that failed before POST says nothing about the original attempt.
        const release = outcome === 'not_applied' && row.state === 'acquired' &&
          project.head_revision === row.expected_revision && project.current_version_id === row.base_version_id &&
          row.expires_at > await clock(tx);
        const shelf = shelfRevision ?? row.shelf_revision;
        const state = release ? 'not_applied' : shelf ? 'committed' : 'unknown';
        // After expiry only record evidence for this still-unclaimed generation.
        // Never release, overwrite a terminal outcome or reuse a prior attestation.
        const saved = await tx.query(`UPDATE design_mcp_requests SET state=$4, failure_code=$5,
          verified_key=NULL, verified_payload=NULL, verified_generation=NULL, verified_head=NULL, replay_until=NULL,
          design_revision=$6, design_version_id=$7, shelf_revision=$8, updated_at=clock_timestamp()
          WHERE project_id=$1 AND request_key=$2 AND generation=$3 AND state IN ('acquired','recovering')
          AND ($4 <> 'not_applied' OR expires_at > clock_timestamp())`,
        [projectId, lease.key, lease.generation, state, code, project.head_revision, project.current_version_id, shelf]);
        if (saved.rowCount === 1 && state !== 'not_applied') {
          const reason = state === 'committed' && lostAuthority({ ...row, failure_code: code })
            ? 'lost_authority'
            : 'reconciliation_required';
          return { reason, state };
        }
        return null;
      });
      if (reconciled) {
        metrics?.recordDraftLossConfirmed(reconciled.reason);
        console.warn('External MCP write requires reconciliation', { projectId, requestId: lease.requestId,
          generation: lease.generation, outcome: reconciled.state, code });
      }
    },
  };
}

/** B calls this under the project lock for non-MCP writes, before any receipt lookup. */
export async function guardOtherWrite(tx: Queryable, write: {
  projectId: string; requestId: string; source: 'manual' | 'visual' | 'restore' | 'agent';
  agentRevision?: string;
}): Promise<void> {
  if (write.requestId.trimStart().startsWith(prefix)) conflict();
  await assertWritable(tx, write.projectId);
  // An ordinary Pilot receipt must never alias an MCP version by revision.
  if (write.source === 'agent' || write.agentRevision !== undefined) {
    if (!write.agentRevision) conflict();
    const receipt = await tx.query(`SELECT 1 FROM design_mcp_requests
      WHERE project_id=$1 AND (request_id=$2 OR (state IN ('completed','quarantined') AND shelf_revision=$3))`,
      [write.projectId, write.requestId, write.agentRevision]);
    if (receipt.rows.length) conflict();
  }
}
