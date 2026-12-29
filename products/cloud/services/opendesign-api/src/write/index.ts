import { viewer, type PresenceStore } from '../collab/presence.js';
import { randomUUID } from 'node:crypto';
import { computeProjectCapabilities, type AuthorizeDesign } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type {
  DesignProjectRecord, DesignVersionRecord, ManifestFileEntry, Queryable, TransactionalDb,
} from '../db/types.js';
import { mapShelfErrorToCloudError, type ShelfClient } from '../shelf/client.js';
import { normalizeManifestDigests } from '../shelf/digest.js';
import {
  classifyVersionRegisterError,
  type DesignBackendMetrics,
} from '../observability/metrics.js';
import { guardOtherWrite } from './mcp-requests.js';

export interface WriteDeps {
  db: TransactionalDb;
  presence?: PresenceStore | undefined;
  // Bound to the originating actor, including for Pilot completion callbacks.
  authorize: AuthorizeDesign;
  shelf: Pick<ShelfClient, 'commit' | 'listFiles'>;
  metrics?: DesignBackendMetrics;
}

interface ProjectInput { workspaceId: string; projectId: string }
interface WriteInput extends ProjectInput { requestId: string; label?: string }
type Revision = string | number;

export interface SnapshotInput extends WriteInput {
  expectedRevision: Revision;
  source?: 'manual' | 'visual';
  summary?: string;
  puts?: Array<{ path: string; content: string; encoding?: 'utf8' | 'base64'; contentType?: string }>;
  blobRefs?: Array<{ path: string; blobSha256: string; contentType?: string }>;
  deletes?: string[];
}
export interface RestoreInput extends WriteInput {
  targetVersionId: string;
  expectedRevision?: Revision;
}
export interface AgentChangeInput extends WriteInput {
  shelfRevision: Revision;
  summary?: string;
}

type AccessRow = Pick<DesignProjectRecord,
  'project_id' | 'workspace_id' | 'owner_member_id' | 'visibility' | 'project_mode'>;

function requireProject<T extends AccessRow>(row: T | undefined, workspaceId: string): T {
  if (!row || row.workspace_id !== workspaceId) {
    throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
  }
  return row;
}

function access(row: AccessRow) {
  return {
    projectId: row.project_id, workspaceId: row.workspace_id, ownerMemberId: row.owner_member_id,
    visibility: row.visibility, projectMode: row.project_mode,
  };
}

export async function getProjectPollingState(
  { db, authorize, presence }: Pick<WriteDeps, 'db' | 'authorize' | 'presence'>,
  { workspaceId, projectId, filePath }: ProjectInput & { filePath?: string | null },
) {
  type State = AccessRow & Pick<DesignProjectRecord, 'head_revision' | 'current_version_id' | 'updated_at'> &
    { version_count: string; open_comment_count: string };
  const { rows } = await db.query<State>(`
    SELECT project_id, workspace_id, owner_member_id, visibility, project_mode,
           head_revision, current_version_id, updated_at,
           (SELECT COUNT(*) FROM design_project_versions WHERE project_id = $1) AS version_count,
           (SELECT COUNT(*) FROM design_project_comments WHERE project_id = $1 AND status = 'open') AS open_comment_count
      FROM design_projects WHERE project_id = $1 AND deleted_at IS NULL`, [projectId]);
  const row = requireProject(rows[0], workspaceId);
  const project = access(row);
  const { context } = await authorize({ operation: 'project.read', workspaceId, project });
  requireProject(row, context.workspaceId);
  let activeViewers;
  if (presence && context.workspaceType === 'team' && project.visibility === 'team') {
    try {
      // Authorization can wait on AMR. Serialize the short lease write with
      // visibility, trash and move updates so a stale poll cannot undo DEL.
      activeViewers = await db.withTransaction(async tx => {
        const current = await tx.query(`SELECT 1 FROM design_projects
          WHERE project_id = $1 AND workspace_id = $2 AND visibility = 'team'
            AND deleted_at IS NULL FOR SHARE`, [projectId, workspaceId]);
        if (current.rows.length) return presence.touch({ workspaceId, projectId }, viewer(context, filePath));
      });
    } catch { console.warn('Presence unavailable'); }
  }
  return {
    ...(activeViewers && { activeViewers }),
    projectId, headRevision: row.head_revision, currentVersionId: row.current_version_id,
    updatedAt: row.updated_at.toISOString(), versionCount: Number(row.version_count),
    openCommentCount: Number(row.open_comment_count), capabilities: computeProjectCapabilities(context, project),
  };
}

function conflict(headRevision: string): never {
  throw new CloudError('REVISION_CONFLICT', 'Project revision changed', { details: { headRevision } });
}

export async function manifest(shelf: Pick<ShelfClient, 'listFiles'>, projectId: string, revision: string, signal?: AbortSignal) {
  const files: ManifestFileEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await shelf.listFiles({ projectId, revision, recursive: true, ...(cursor && { cursor }), ...(signal && { signal }) });
    if (page.revision !== revision) throw new CloudError('SHELF_UNAVAILABLE', 'Unexpected Shelf revision');
    for (const file of page.files) files.push(file);
    cursor = page.nextCursor;
  } while (cursor);
  return files;
}

interface Append {
  source: 'manual' | 'visual' | 'restore' | 'agent';
  summary?: string | undefined;
  expectedRevision?: Revision | undefined;
  agentRevision?: string;
  targetVersionId?: string;
  apply(tx: Queryable, row: DesignProjectRecord, recheck: () => ReturnType<AuthorizeDesign>):
    Promise<{ revision: string; files: ManifestFileEntry[] }>;
}

function result(version: DesignVersionRecord, idempotentReplay: boolean) {
  return {
    applied: true, idempotentReplay, versionId: version.version_id, revision: version.shelf_revision,
    version: idempotentReplay ? { ...version, files_manifest: normalizeManifestDigests(version.files_manifest) } : version,
  };
}

interface SnapshotChecks {
  locked(tx: Queryable, row: DesignProjectRecord): Promise<void>;
  beforePublication(tx: Queryable): Promise<void>;
  registered(tx: Queryable, version: DesignVersionRecord): Promise<void>;
}

export async function append({ db, authorize, metrics }: Pick<WriteDeps, 'db' | 'authorize' | 'metrics'>, input: WriteInput,
  change: Append, snapshot?: SnapshotChecks) {
  const { projectId, workspaceId, requestId } = input;
  const before = await db.query<AccessRow>(`
    SELECT project_id, workspace_id, owner_member_id, visibility, project_mode
      FROM design_projects WHERE project_id = $1 AND deleted_at IS NULL`, [projectId]);
  const { context } = await authorize({
    operation: change.source === 'restore' ? 'project.restoreVersion' : 'project.write',
    workspaceId, project: access(requireProject(before.rows[0], workspaceId)),
  });

  try {
    const written = await db.withTransaction(async tx => {
      if (snapshot) await tx.query("SET LOCAL lock_timeout = '5s'");
      const locked = await tx.query<DesignProjectRecord>(
        'SELECT * FROM design_projects WHERE project_id = $1 AND deleted_at IS NULL FOR UPDATE', [projectId]);
      const row = requireProject(locked.rows[0], context.workspaceId);
      if (row.owner_member_id !== context.workspaceMemberId || row.project_mode !== 'editable') {
        throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
      }

      const recheck = () => authorize({
        operation: change.source === 'restore' ? 'project.restoreVersion' : 'project.write',
        workspaceId, project: access(row), db: tx, expectedMemberId: context.workspaceMemberId,
      });

      await recheck();

      if (snapshot) {
        await snapshot.locked(tx, row);
      } else {
        await guardOtherWrite(tx, { projectId, requestId, source: change.source,
          ...(change.agentRevision !== undefined && { agentRevision: change.agentRevision }) });
        // Request identity wins even if a later write has advanced the head.
        const prior = await tx.query<DesignVersionRecord>(
          'SELECT * FROM design_project_versions WHERE project_id = $1 AND request_id = $2', [projectId, requestId]);
        if (prior.rows[0]) return result(prior.rows[0], true);
        if (change.agentRevision !== undefined) {
          const recorded = await tx.query<DesignVersionRecord>(
            'SELECT * FROM design_project_versions WHERE project_id = $1 AND shelf_revision = $2',
            [projectId, change.agentRevision]);
          if (recorded.rows[0]) return result(recorded.rows[0], true);
          if (BigInt(change.agentRevision) < BigInt(row.head_revision)) conflict(row.head_revision);
        }
      }
      if (change.expectedRevision !== undefined && String(change.expectedRevision) !== String(row.head_revision)) {
        conflict(row.head_revision);
      }

      const { revision, files } = await change.apply(tx, row, recheck);
      // Shelf may replay an old commit after a PG rollback and an intervening Pilot turn.
      if ((snapshot || change.source !== 'agent') && BigInt(revision) <= BigInt(row.head_revision)) conflict(row.head_revision);
      // A membership can change while Shelf is returning the commit or a paginated manifest.
      await recheck();
      if (snapshot) await snapshot.beforePublication(tx);
      const versionId = randomUUID();
      const inserted = await tx.query<DesignVersionRecord>(`
        INSERT INTO design_project_versions
          (version_id, project_id, shelf_revision, source, label, summary, restored_from_version_id,
           request_id, created_by_app_user_id, created_by_member_id, files_manifest)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) RETURNING *`,
        [versionId, projectId, revision, change.source, input.label ?? '', change.summary ?? '',
          change.targetVersionId ?? null, requestId, context.appUserId, context.workspaceMemberId, JSON.stringify(files)]);
      await tx.query(`
        UPDATE design_projects SET head_revision = $2, current_version_id = $3, updated_at = NOW()
        WHERE project_id = $1`, [projectId, revision, versionId]);
      if (snapshot) await snapshot.registered(tx, inserted.rows[0]!);
      return result(inserted.rows[0]!, false);
    });
    metrics?.recordVersionRegister({
      source: change.source,
      outcome: written.idempotentReplay ? 'idempotent_replay' : 'registered',
      failureCode: 'none',
    });
    return written;
  } catch (error) {
    const classified = classifyVersionRegisterError(error);
    if (classified) {
      metrics?.recordVersionRegister({
        source: change.source,
        outcome: classified.outcome,
        failureCode: classified.failureCode,
      });
    }
    throw error;
  }
}

export async function saveSnapshot(deps: WriteDeps, input: SnapshotInput) {
  const { shelf } = deps;
  const { expectedRevision, requestId, puts = [], blobRefs = [], deletes = [] } = input;
  if (expectedRevision === undefined) throw new CloudError('INVALID_ARGUMENT', 'Expected revision required');
  return append(deps, input, {
    expectedRevision, source: input.source ?? 'manual', summary: input.summary,
    async apply(_tx, { shelf_project_id: projectId }) {
      try {
        const { revision } = await shelf.commit({
          projectId, requestId, baseRevision: String(expectedRevision), deletes,
          puts: puts.map(({ path, content, encoding, contentType }) => ({
            path, data: Buffer.from(content, encoding ?? 'utf8'), ...(contentType && { contentType }),
          })),
          wirePuts: blobRefs.map(({ path, blobSha256, contentType }) => ({
            path, blobSha256, ...(contentType && { contentType }),
          })),
        });
        return { revision, files: await manifest(shelf, projectId, revision) };
      } catch (error) {
        throw mapShelfErrorToCloudError(error);
      }
    },
  });
}

export async function restoreVersion(deps: WriteDeps, input: RestoreInput) {
  const { shelf } = deps;
  const { targetVersionId, expectedRevision, requestId } = input;
  return append(deps, input, {
    source: 'restore', expectedRevision, targetVersionId,
    async apply(tx, row) {
      const { rows } = await tx.query<DesignVersionRecord>(
        'SELECT * FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
        [row.project_id, targetVersionId]);
      const target = rows[0];
      if (!target) throw new CloudError('VERSION_NOT_FOUND', 'Version not found');
      const projectId = row.shelf_project_id;
      const files = normalizeManifestDigests(target.files_manifest);
      const paths = new Set(files.map(file => file.path));
      try {
        // A collected revision can still have every blob retained by other snapshots.
        await shelf.listFiles({ projectId, revision: target.shelf_revision, limit: 1 });
        const head = await manifest(shelf, projectId, row.head_revision);
        const { revision } = await shelf.commit({
          projectId, requestId, baseRevision: row.head_revision,
          deletes: head.map(file => file.path).filter(path => !paths.has(path)),
          wirePuts: files.map(({ path, blobSha256, contentType }) => ({
            path, blobSha256, ...(contentType && { contentType }),
          })),
        });
        return { revision, files };
      } catch (error) {
        throw mapShelfErrorToCloudError(error, { historicalRevision: true });
      }
    },
  });
}

export async function recordAgentChange(deps: WriteDeps, input: AgentChangeInput) {
  const revision = String(input.shelfRevision);
  if (!/^[1-9]\d{0,18}$/.test(revision) || BigInt(revision) > 9223372036854775807n) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid Shelf revision');
  }
  return append(deps, input, {
    source: 'agent', agentRevision: revision, summary: input.summary,
    async apply(_tx, row) {
      try {
        return { revision, files: await manifest(deps.shelf, row.shelf_project_id, revision) };
      } catch (error) {
        throw mapShelfErrorToCloudError(error);
      }
    },
  });
}
