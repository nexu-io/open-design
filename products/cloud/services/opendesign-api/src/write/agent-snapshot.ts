import { createHash } from 'node:crypto';
import type { DesignMcpErrorCode, DesignMcpWriteInput, DesignMcpWriteResult } from '@open-design/contracts';
import type { McpCredentials } from '../auth/mcp-credentials.js';
import { DesignAccessError } from '../auth/design-authorize.js';
import { adaptContractAAuthorizer, type AuthorizeDesign } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import { ExternalMcpError, type McpBindTool } from '../contracts/external-mcp.js';
import type { DesignVersionRecord, Queryable, TransactionalDb } from '../db/types.js';
import { mapShelfErrorToCloudError, ShelfError, type ShelfClient, type ShelfWriteResult } from '../shelf/client.js';
import type { DesignBackendMetrics } from '../observability/metrics.js';
import { append, manifest } from './index.js';
import type { McpFailureEvidence, McpRequests, McpWriteBinding } from './mcp-requests.js';

/** No blob preparation, deletes or caller-provided receipt. Invoke beforePost after serialization. */
export interface AgentShelf extends Pick<ShelfClient, 'listFiles'> {
  commitEntry(input: {
    projectId: string; requestId: string; baseRevision: string; path: string; content: string;
    beforePost: () => Promise<void>;
  }): Promise<ShelfWriteResult>;
}

export interface AgentSnapshotDeps {
  db: TransactionalDb;
  shelf: AgentShelf;
  bindTool: McpBindTool;
  credentials: Pick<McpCredentials, 'resolveCredential' | 'lockForPublication'>;
  requests: McpRequests;
  metrics?: DesignBackendMetrics;
  recordSuccess(tx: Queryable, binding: McpWriteBinding,
    result: DesignMcpWriteResult): Promise<void>;
}

const maxRevision = 9223372036854775807n;

function validate(input: DesignMcpWriteInput) {
  const { requestId, expectedRevision, path, content } = input;
  if (Object.keys(input).length !== 4 || typeof requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId) ||
      typeof expectedRevision !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(expectedRevision) ||
      BigInt(expectedRevision) > maxRevision || typeof path !== 'string' ||
      !/\.(?:html?|md|markdown)$/i.test(path) || /^[a-z][a-z0-9+.-]*:/i.test(path.trimStart()) ||
      /[\\\p{Cc}\p{Cs}]/u.test(path) || path.split('/').some(s => !s.trim() || s === '.' || s === '..') ||
      typeof content !== 'string' || !content || /[\0\p{Cs}]/u.test(content)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid entry write');
  }
  if (Buffer.byteLength(content) > 262144) throw new CloudError('PAYLOAD_TOO_LARGE', 'Entry too large');
}

function reconciliation() {
  return new ExternalMcpError({ error: {
    code: 'RECONCILIATION_REQUIRED', message: 'Project write needs reconciliation', retryable: false,
  } });
}

function failureCode(error: unknown): DesignMcpErrorCode {
  if (error instanceof ExternalMcpError) return error.failure.error.code;
  if (error instanceof DesignAccessError) return error.code;
  if (error instanceof CloudError) {
    switch (error.code) {
      case 'CONFLICT': case 'PREVIEW_ORIGIN_ISOLATED': case 'PUBLICATION_NOT_FOUND': case 'PUBLICATION_STOPPED':
        return 'SERVICE_UNAVAILABLE';
      default: return error.code;
    }
  }
  return 'SERVICE_UNAVAILABLE';
}

/** Server-only. Derive authorization from the binding and guard the actual Shelf POST. */
export async function commitSnapshot(
  deps: AgentSnapshotDeps, original: McpWriteBinding, args: Readonly<DesignMcpWriteInput>,
): Promise<DesignMcpWriteResult> {
  const input = Object.freeze({ ...args });
  const binding = Object.freeze({ ...original });
  if (binding.source !== 'mcp' || binding.credentialKind !== 'mcp' ||
      binding.tool !== 'design_write_entry' || binding.action !== 'project.write') {
    throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Invalid entry writer');
  }
  validate(input);
  const { projectId, workspaceId } = binding;
  const { path, content, expectedRevision, requestId } = input;
  const { db, shelf, requests, credentials } = deps;
  if (![db?.query, db?.withTransaction, shelf?.commitEntry, shelf?.listFiles, deps.bindTool,
    credentials?.resolveCredential, credentials?.lockForPublication, deps.recordSuccess, requests?.claim,
    requests?.assertWritable, requests?.assertHeld, requests?.complete, requests?.fail].every(fn => typeof fn === 'function')) {
    throw new CloudError('SERVICE_UNAVAILABLE', 'Entry write unavailable');
  }
  const tool = deps.bindTool(binding, credentials.resolveCredential);
  const authorize: AuthorizeDesign = access => adaptContractAAuthorizer(async request => {
    if (request.action !== 'project.write' || request.workspaceId !== workspaceId || request.projectId !== projectId) {
      throw new DesignAccessError('INSUFFICIENT_SCOPE', 'Invalid entry target');
    }
    return tool.run(async grant => grant, access.db);
  })(access);

  const claim = await tool.run(() => requests.claim(binding, input));
  if (claim.state === 'completed') {
    return tool.run(async () => {
      const { versionId, revision } = claim.result;
      return { projectId, requestId, versionId, revision, idempotentReplay: true };
    });
  }

  const { lease } = claim;
  const next = String(BigInt(expectedRevision) + 1n);
  // Track this generation separately from any unresolved earlier dispatch.
  const attempt: { outcome: McpFailureEvidence['outcome'] } = { outcome: 'not_applied' };
  const result = (versionId: string): DesignMcpWriteResult =>
    ({ projectId, requestId, versionId, revision: next, idempotentReplay: false });
  try {
    const written = await append({ db, authorize, ...(deps.metrics && { metrics: deps.metrics }) }, { projectId, workspaceId, requestId: lease.key }, {
      source: 'agent', expectedRevision,
      async apply(tx, row, recheck) {
        const physical = row.shelf_project_id;
        if (path !== row.entry_path) throw new CloudError('INVALID_ARGUMENT', 'Expected project entry');
        const current = await tx.query<DesignVersionRecord>(
          'SELECT * FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
          [projectId, row.current_version_id]);
        const base = current.rows[0];
        if (!base) throw new CloudError('VERSION_NOT_FOUND', 'Current version unavailable');
        if (base.shelf_revision !== expectedRevision) throw reconciliation();
        if (!base.files_manifest.some(file => file.path === path)) throw new CloudError('NOT_FOUND', 'Entry missing');

        const dispatch = { started: false, allowed: false };
        try {
          const receipt = await shelf.commitEntry({
            projectId: physical, requestId: lease.key, baseRevision: expectedRevision, path, content,
            async beforePost() {
              if (dispatch.started) throw reconciliation();
              dispatch.started = true;
              await requests.assertHeld(tx, lease);
              await recheck();
              await requests.assertHeld(tx, lease);
              dispatch.allowed = true;
              attempt.outcome = 'unknown';
            },
          });
          if (!dispatch.allowed || receipt.projectId !== physical || receipt.revision !== next) throw reconciliation();
        } catch (error) {
          if (!(error instanceof ShelfError)) throw error;
          if (error.status === 423 || (error.status === 409 && error.code === 'revision_conflict')) attempt.outcome = 'not_applied';
          throw mapShelfErrorToCloudError(error);
        }
        const files = await manifest(shelf, physical, next).catch(error => {
          throw mapShelfErrorToCloudError(error);
        });
        const entries = files.filter(file => file.path === path);
        if (entries.length !== 1 || entries[0]!.sizeBytes !== Buffer.byteLength(content) ||
            entries[0]!.blobSha256 !== createHash('sha256').update(content).digest('hex')) throw reconciliation();
        attempt.outcome = 'committed';
        return { revision: next, files };
      },
    }, {
      async locked(tx, row) {
        if (row.owner_app_user_id !== binding.appUserId) throw new CloudError('FORBIDDEN', 'Project owner changed');
        await requests.assertWritable(tx, projectId, lease);
        await requests.assertHeld(tx, lease);
        if (BigInt(expectedRevision) === maxRevision) throw new CloudError('REVISION_CONFLICT', 'Revision exhausted');
        const recorded = await tx.query(`SELECT 1 FROM design_project_versions
          WHERE project_id = $1 AND (request_id = $2 OR shelf_revision > $3) LIMIT 1`,
          [projectId, lease.key, row.head_revision]);
        if (recorded.rows.length) throw reconciliation();
      },
      async beforePublication(tx) {
        await requests.assertHeld(tx, lease);
        await credentials.lockForPublication(tx, binding);
      },
      async registered(tx, version) {
        const receipt = result(version.version_id);
        await requests.complete(tx, lease, receipt);
        await deps.recordSuccess(tx, binding, receipt);
      },
    });
    return result(written.versionId);
  } catch (cause) {
    const { outcome } = attempt;
    const error = outcome === 'not_applied' && cause instanceof Error && 'code' in cause && cause.code === '55P03'
      ? new CloudError('PROJECT_BUSY', 'Project write in progress', { details: { retryAfterMs: 1000 } })
      : cause;
    const code = failureCode(error);
    const evidence: McpFailureEvidence = outcome === 'committed' ? { code, outcome, shelfRevision: next } :
      { code, outcome: claim.state === 'recovering' || code === 'RECONCILIATION_REQUIRED' ? 'unknown' : outcome };
    try {
      await requests.fail(lease, evidence);
    } catch {
      deps.metrics?.recordDraftLossConfirmed('reconciliation_required');
      throw reconciliation();
    }
    // fail may have ignored a stale lease. Preserve backoff without releasing the earlier fence.
    if (outcome === 'not_applied' && code === 'PROJECT_BUSY') throw error;
    if (evidence.outcome !== 'not_applied') throw reconciliation();
    if (error instanceof DesignAccessError || error instanceof CloudError || error instanceof ExternalMcpError) throw error;
    throw new CloudError('SERVICE_UNAVAILABLE', 'Entry write unavailable');
  }
}
