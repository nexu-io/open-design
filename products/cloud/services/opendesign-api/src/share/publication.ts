import { randomBytes, randomUUID } from 'node:crypto';
import type { AuthorizeDesign, DesignOperation } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type {
  DesignProjectRecord, DesignPublicationRecord, DesignVersionRecord, ManifestFileEntry, Queryable, TransactionalDb,
} from '../db/types.js';
import { mapShelfErrorToCloudError, type ShelfClient } from '../shelf/client.js';
import { normalizeManifestDigests } from '../shelf/digest.js';
import { resolveShareLinkOrigin, type ShareOrigins } from './origin.js';

export interface PublicationDependencies extends ShareOrigins {
  db: TransactionalDb;
  shelf: Pick<ShelfClient, 'listFiles' | 'createProject'>;
  authorizeDesign: AuthorizeDesign;
}

export const actions = ['publish', 'update', 'stop', 'resume', 'new_link'] as const;
export interface PublicationCommand {
  projectId: string;
  workspaceId?: string;
  action: typeof actions[number];
  versionId?: string;
  requestId: string;
}

function token() {
  return randomBytes(24).toString('base64url');
}

// A tombstone outside the visitor token namespace also prevents resume after a round-trip move.
export async function stopPublicationOnProjectMove(tx: Queryable, projectId: string) {
  await tx.query(`UPDATE design_publications SET status = 'stopped', stop_reason = 'moved_workspace', stopped_at = NOW(),
    updated_at = NOW(), public_token = $2 WHERE project_id = $1`, [projectId, 'revoked:' + token()]);
}

async function authorizedProject(
  tx: Queryable, authorize: AuthorizeDesign, id: string, operation: DesignOperation, expectedWorkspaceId?: string,
) {
  const [p] = (await tx.query<DesignProjectRecord>(
    `SELECT * FROM design_projects WHERE project_id = $1 AND deleted_at IS NULL
     ${operation === 'project.read' ? 'FOR SHARE' : 'FOR UPDATE'}`, [id])).rows;
  if (!p || (expectedWorkspaceId !== undefined && p.workspace_id !== expectedWorkspaceId)) {
    throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
  }
  await authorize({
    operation, workspaceId: p.workspace_id, db: tx,
    project: {
      projectId: id, workspaceId: p.workspace_id, ownerMemberId: p.owner_member_id,
      visibility: p.visibility, projectMode: p.project_mode,
    },
  });
  return p;
}

async function current(tx: Queryable, projectId: string) {
  return (await tx.query<DesignPublicationRecord>(
    'SELECT * FROM design_publications WHERE project_id = $1', [projectId])).rows[0];
}

function status(row: DesignPublicationRecord | undefined, origin: string, workspaceId: string) {
  if (!row || row.workspace_id !== workspaceId || row.public_token.startsWith('revoked:')) return null;
  return {
    status: row.status, publicToken: row.public_token, url: origin + '/s/' + row.public_token,
    generation: row.generation, title: row.title, entryPath: row.entry_path,
    sourceVersionId: row.source_version_id, sourceRevision: row.source_revision,
    publishedAt: row.published_at, stoppedAt: row.stopped_at,
  };
}

export async function getPublicationStatus(deps: PublicationDependencies, projectId: string, workspaceId?: string) {
  const origin = resolveShareLinkOrigin(deps);
  return deps.db.withTransaction(async tx => {
    const p = await authorizedProject(tx, deps.authorizeDesign, projectId, 'project.read', workspaceId);
    return status(await current(tx, projectId), origin, p.workspace_id);
  });
}

async function source(tx: Queryable, shelf: PublicationDependencies['shelf'], p: DesignProjectRecord,
  versionId: string | null) {
  if (versionId !== null) {
    const [version] = (await tx.query<DesignVersionRecord>(
      'SELECT * FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
      [p.project_id, versionId])).rows;
    if (!version) throw new CloudError('VERSION_NOT_FOUND', 'Version not found');
    return { files: normalizeManifestDigests(version.files_manifest), revision: version.shelf_revision };
  }
  const revision = p.head_revision;
  const files: ManifestFileEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await shelf.listFiles({
      projectId: p.shelf_project_id, revision, recursive: true, ...(cursor && { cursor }),
    }).catch(error => { throw mapShelfErrorToCloudError(error, { historicalRevision: true }); });
    for (const file of page.files) files.push(file);
    cursor = page.nextCursor;
  } while (cursor);
  return { files, revision };
}

export async function managePublication(deps: PublicationDependencies, command: PublicationCommand) {
  const { projectId, action, requestId } = command;
  if (!actions.includes(action)) throw new CloudError('INVALID_ARGUMENT', 'Invalid publication action');
  const origin = resolveShareLinkOrigin(deps);
  return deps.db.withTransaction(async tx => {
    // Serialize generation allocation with other publishers and project moves, even on first publish.
    const p = await authorizedProject(tx, deps.authorizeDesign, projectId,
      action === 'stop' ? 'share.stop' : 'project.publish', command.workspaceId);
    const previous = await current(tx, projectId);
    const existing = status(previous, origin, p.workspace_id);
    if (!existing && action !== 'publish' && action !== 'new_link') {
      throw new CloudError('PUBLICATION_NOT_FOUND', 'Publication not found');
    }
    if (action === 'stop' || action === 'resume') {
      const next = action === 'stop' ? 'stopped' : 'active';
      if (existing?.status === next) return existing;
      await tx.query(`UPDATE design_publications SET status = $2,
        stop_reason = CASE WHEN $2 = 'stopped' THEN 'stopped_by_owner' ELSE NULL END,
        stopped_at = CASE WHEN $2 = 'stopped' THEN NOW() ELSE NULL END, updated_at = NOW()
        WHERE project_id = $1`, [projectId, next]);
    } else {
      const generation = (previous?.generation ?? 0) + 1;
      const versionId = command.versionId ?? p.current_version_id;
      const { files, revision } = await source(tx, deps.shelf, p, versionId);
      if (!files.some(file => file.path === p.entry_path)) {
        throw new CloudError('INVALID_ARGUMENT', 'Publication entry file missing');
      }
      const snapshot = await deps.shelf.createProject({
        requestId: `${requestId}:pub-gen-${generation}`,
        title: `${p.title} (published v${generation})`,
        wireFiles: files.map(({ path, blobSha256, contentType }) =>
          ({ path, blobSha256, ...(contentType && { contentType }) })),
      }).catch(error => { throw mapShelfErrorToCloudError(error, { historicalRevision: true }); });
      if (snapshot.revision !== '1' || snapshot.projectId === p.shelf_project_id) {
        throw new CloudError('SHELF_UNAVAILABLE', 'Invalid publication snapshot');
      }
      await tx.query(`INSERT INTO design_publications
        (publication_id, project_id, workspace_id, owner_member_id, public_token, status, stop_reason, generation,
         title, entry_path, source_version_id, source_revision, snapshot_shelf_project_id, files_manifest)
        VALUES ($1,$2,$3,$4,$5,'active',NULL,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (project_id) DO UPDATE SET
          workspace_id = EXCLUDED.workspace_id, owner_member_id = EXCLUDED.owner_member_id,
          public_token = EXCLUDED.public_token, status = 'active', stop_reason = NULL, generation = EXCLUDED.generation,
          title = EXCLUDED.title, entry_path = EXCLUDED.entry_path, source_version_id = EXCLUDED.source_version_id,
          source_revision = EXCLUDED.source_revision, snapshot_shelf_project_id = EXCLUDED.snapshot_shelf_project_id,
          files_manifest = EXCLUDED.files_manifest, published_at = NOW(), stopped_at = NULL, updated_at = NOW()`,
      [randomUUID(), projectId, p.workspace_id, p.owner_member_id,
        action === 'new_link' ? token() : existing?.publicToken ?? token(), generation,
        p.title, p.entry_path, versionId, revision, snapshot.projectId, JSON.stringify(files)]);
    }
    return status(await current(tx, projectId), origin, p.workspace_id);
  });
}
