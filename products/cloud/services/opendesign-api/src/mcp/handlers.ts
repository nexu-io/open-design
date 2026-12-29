import { createHash } from 'node:crypto';
import type { DesignMcpState } from '@open-design/contracts';
import type { DesignAccessGrant } from '../auth/design-auth-context.js';
import { adaptContractAAuthorizer } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { McpBinding } from '../contracts/external-mcp.js';
import type { DesignVersionRecord, ManifestFileEntry, TransactionalDb } from '../db/types.js';
import { mapShelfErrorToCloudError, ShelfError, type ShelfClient } from '../shelf/client.js';
import { parseShelfDigest } from '../shelf/digest.js';
import { commitSnapshot, type AgentSnapshotDeps } from '../write/agent-snapshot.js';
import { getProjectPollingState } from '../write/index.js';
import type { McpHandlers } from './registry.js';

type Dependencies = Omit<AgentSnapshotDeps, 'recordSuccess'> & {
  shelf: Pick<ShelfClient, 'commitEntry' | 'listFiles' | 'readFileStream'>;
  allowsProject(workspaceId: string, projectId: string): boolean;
  maxConcurrentWrites: number;
};

const recordSuccess: AgentSnapshotDeps['recordSuccess'] = async (tx, binding, result) => {
  const { projectId, source, tool, appUserId, workspaceId, workspaceMemberId } = binding;
  const saved = await tx.query(`INSERT INTO design_mcp_usage
    (project_id,request_id,version_id,source,tool,app_user_id,workspace_id,workspace_member_id,outcome)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'success')`,
  [projectId, result.requestId, result.versionId, source, tool, appUserId, workspaceId, workspaceMemberId]);
  if (saved.rowCount !== 1) throw new CloudError('SERVICE_UNAVAILABLE', 'Missing write event');
};

function forbidden(): never {
  throw new CloudError('FORBIDDEN', 'Project access denied');
}

async function state(db: TransactionalDb, binding: McpBinding<'design_get_state'>,
  grant: DesignAccessGrant): Promise<DesignMcpState> {
  // Polling and entry metadata must observe the same snapshot even across a concurrent save or move.
  return db.withTransaction(async tx => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { projectId, workspaceId, appUserId, workspaceMemberId } = binding;
    const authorize = adaptContractAAuthorizer(async request => {
      if (request.action !== 'project.read' || request.projectId !== projectId || request.workspaceId !== workspaceId) forbidden();
      return grant;
    });
    const snapshot: TransactionalDb = { query: tx.query.bind(tx), withTransaction: fn => fn(tx) };
    const { headRevision, currentVersionId, versionCount } =
      await getProjectPollingState({ db: snapshot, authorize }, { projectId, workspaceId });
    const { rows: [row] } = await tx.query<{ entry_path: string }>(`SELECT entry_path FROM design_projects
      WHERE project_id=$1 AND workspace_id=$2 AND owner_app_user_id=$3 AND owner_member_id=$4 AND deleted_at IS NULL`,
    [projectId, workspaceId, appUserId, workspaceMemberId]);
    if (!row) throw new CloudError('PROJECT_NOT_FOUND', 'Project unavailable');
    return { projectId, entryPath: row.entry_path, headRevision, currentVersionId, versionCount };
  });
}

function corrupt(): never {
  throw new CloudError('SHELF_UNAVAILABLE', 'Invalid registered entry');
}

async function readText(shelf: Dependencies['shelf'], projectId: string, revision: string, file: ManifestFileEntry) {
  const { path, sizeBytes, blobSha256 } = file;
  const digest = parseShelfDigest(blobSha256);
  if (!digest || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) corrupt();
  if (sizeBytes > 262144) throw new CloudError('PAYLOAD_TOO_LARGE', 'Entry too large');
  const data = Buffer.alloc(sizeBytes);
  try {
    const result = await shelf.readFileStream({ projectId, revision, path });
    if (result.status !== 'ok') corrupt();
    const reader = result.stream.getReader();
    let offset = 0;
    try {
      if (result.revision !== revision || (result.sizeBytes !== undefined && result.sizeBytes !== sizeBytes)) corrupt();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (offset + value.byteLength > sizeBytes) corrupt();
        data.set(value, offset);
        offset += value.byteLength;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    if (offset !== sizeBytes || createHash('sha256').update(data).digest('hex') !== digest) corrupt();
  } catch (error) {
    if (error instanceof ShelfError && error.status === 410) {
      throw new CloudError('REVISION_GC_PURGED', 'Revision unavailable');
    }
    throw mapShelfErrorToCloudError(error, { historicalRevision: true });
  }
  try {
    // Preserve a leading BOM, whitespace and line endings exactly.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    if (!text.includes('\0')) return text;
  } catch { /* Invalid UTF-8. */ }
  throw new CloudError('INVALID_ARGUMENT', 'Invalid entry text');
}

async function readEntry({ db, shelf }: Dependencies, binding: McpBinding<'design_read_entry'>) {
  const { projectId, workspaceId, appUserId, workspaceMemberId } = binding;
  // One statement pins the physical project, registered version, path and manifest. Release
  // the connection before fetching bytes. A later save cannot change the selected revision.
  type Entry = { shelf_project_id: string; entry_path: string } &
    Partial<Pick<DesignVersionRecord, 'version_id' | 'shelf_revision' | 'files_manifest'>>;
  const { rows: [row] } = await db.query<Entry>(`
    SELECT p.shelf_project_id,p.entry_path,v.version_id,v.shelf_revision,v.files_manifest
    FROM design_projects p LEFT JOIN design_project_versions v ON v.project_id=p.project_id
      AND v.version_id=p.current_version_id AND v.shelf_revision=p.head_revision
    WHERE p.project_id=$1 AND p.workspace_id=$2 AND p.owner_app_user_id=$3 AND p.owner_member_id=$4
      AND p.deleted_at IS NULL`, [projectId, workspaceId, appUserId, workspaceMemberId]);
  if (!row) throw new CloudError('PROJECT_NOT_FOUND', 'Project unavailable');
  const { version_id: versionId, shelf_revision: revision, entry_path: path } = row;
  if (!versionId || !revision) throw new CloudError('VERSION_NOT_FOUND', 'Current version unavailable');
  if (!/\.(?:html?|md|markdown)$/i.test(path) || /[\\\p{Cc}\p{Cs}]/u.test(path) ||
      /^[a-z][a-z0-9+.-]*:/i.test(path.trimStart()) || path.split('/').some(s => !s.trim() || s === '.' || s === '..')) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid entry path');
  }
  const entries = row.files_manifest?.filter(file => file.path === path);
  if (!entries?.length) throw new CloudError('NOT_FOUND', 'Entry unavailable');
  if (entries.length !== 1) corrupt();
  const content = await readText(shelf, row.shelf_project_id, revision, entries[0]!);
  return { projectId, versionId, revision, path, content };
}

export function createMcpHandlers(deps: Dependencies): Required<McpHandlers> {
  const snapshot = { ...deps, recordSuccess };
  let active = 0;
  function check(binding: McpBinding, { request, context }: DesignAccessGrant) {
    if (!deps.allowsProject(binding.workspaceId, binding.projectId) ||
        request.action !== binding.action || request.projectId !== binding.projectId ||
        request.workspaceId !== binding.workspaceId || context.workspaceId !== binding.workspaceId ||
        context.workspaceMemberId !== binding.workspaceMemberId || context.appUserId !== binding.appUserId) forbidden();
  }
  return {
    async design_get_state(binding, _, grant) {
      check(binding, grant);
      return state(deps.db, binding, grant);
    },
    async design_read_entry(binding, _, grant) {
      check(binding, grant);
      return readEntry(deps, binding);
    },
    async design_write_entry(binding, input, grant) {
      check(binding, grant);
      if (active >= deps.maxConcurrentWrites) {
        throw new CloudError('PROJECT_BUSY', 'External writes busy', { details: { retryAfterMs: 1000 } });
      }
      active++;
      try {
        // A rolling upgrade can leave 0009 present without 0010. Fail before claim
        // and Shelf dispatch if the success ledger is missing or not writable.
        const { rows } = await deps.db.query<{ writable: boolean }>(
          "SELECT has_table_privilege(to_regclass('design_mcp_usage'), 'INSERT') AS writable");
        if (rows[0]?.writable !== true) throw new CloudError('SERVICE_UNAVAILABLE', 'Write tracking unavailable');
        return await commitSnapshot(snapshot, binding, input);
      } finally {
        active--;
      }
    },
  };
}
