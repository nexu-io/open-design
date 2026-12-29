import { validId } from '../auth/design-authorize.js';
import { computeProjectCapabilities, type DesignAuthContext } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignProjectRecord } from '../db/types.js';
import { stopPublicationOnProjectMove } from '../share/publication.js';
import type { CollabDeps, ProjectRef } from './projects.js';

type TrashDeps = Pick<CollabDeps, 'db' | 'authorizeDesign' | 'presence'>;
type TrashCommand = ProjectRef & { action: 'trash' | 'restore' | 'delete'; deletedAt?: unknown };
type TrashRow = Pick<DesignProjectRecord, 'project_id' | 'owner_member_id' | 'project_mode' | 'visibility' | 'title'>;

// Preserve PostgreSQL's microseconds. A JavaScript Date would collapse different trash generations.
const fields = 'project_id, owner_member_id, project_mode, visibility, title, CAST(deleted_at AS TEXT) AS trash_stamp';
const owned = 'workspace_id = $1 AND owner_app_user_id = $2 AND owner_member_id = $3';

function canManage(context: DesignAuthContext, row: TrashRow) {
  return computeProjectCapabilities(context, {
    ownerMemberId: row.owner_member_id, projectMode: row.project_mode, visibility: row.visibility,
  }).canManageProject;
}

async function owner(deps: TrashDeps, workspaceId: string) {
  if (!validId(workspaceId)) throw new CloudError('INVALID_ARGUMENT', 'Workspace required');
  const { context } = await deps.authorizeDesign({ operation: 'workspace.read', workspaceId });
  if (context.workspaceId !== workspaceId || !validId(context.appUserId) || !validId(context.workspaceMemberId)) {
    throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace membership required');
  }
  return context;
}

export async function listTrashedProjects(deps: TrashDeps, { workspaceId }: { workspaceId: string }) {
  const actor = await owner(deps, workspaceId);
  const { rows } = await deps.db.query<TrashRow & { trash_stamp: string }>(
    `SELECT ${fields} FROM design_projects WHERE ${owned} AND deleted_at IS NOT NULL
     ORDER BY deleted_at DESC, project_id`, [workspaceId, actor.appUserId, actor.workspaceMemberId],
  );
  return rows.map(row => ({
    projectId: row.project_id, workspaceId, title: row.title, deletedAt: row.trash_stamp,
    canManageProject: canManage(actor, row),
  }));
}

export async function changeProjectTrash(deps: TrashDeps, input: TrashCommand) {
  const { workspaceId, projectId, action, deletedAt } = input;
  if (!validId(projectId) || !['trash', 'restore', 'delete'].includes(action) ||
      (action !== 'trash' && !validId(deletedAt))) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid trash action or missing deletion timestamp');
  }
  const actor = await owner(deps, workspaceId);
  const params = [workspaceId, actor.appUserId, actor.workspaceMemberId, projectId];
  const where = `${owned} AND project_id = $4`;
  const result = await deps.db.withTransaction(async tx => {
    const [row] = (await tx.query<TrashRow & { trash_stamp: string | null }>(
      `SELECT ${fields} FROM design_projects WHERE ${where} FOR UPDATE`, params,
    )).rows;
    if (!row) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
    const { context } = await deps.authorizeDesign({
      operation: 'workspace.read', workspaceId, expectedMemberId: actor.workspaceMemberId, db: tx,
    });
    if (context.workspaceId !== workspaceId || context.appUserId !== actor.appUserId ||
        context.workspaceMemberId !== actor.workspaceMemberId || !canManage(context, row)) {
      throw new CloudError('FORBIDDEN', 'Project management denied');
    }

    if (action === 'trash') {
      if (row.trash_stamp !== null) return { projectId, workspaceId, action, deletedAt: row.trash_stamp };
      await stopPublicationOnProjectMove(tx, projectId);
      const { rows } = await tx.query<{ trash_stamp: string }>(
        `UPDATE design_projects SET deleted_at = NOW(), updated_at = NOW() WHERE ${where}
         RETURNING CAST(deleted_at AS TEXT) AS trash_stamp`, params,
      );
      return { projectId, workspaceId, action, deletedAt: rows[0]!.trash_stamp };
    }
    if (!row.trash_stamp || row.trash_stamp !== deletedAt) {
      throw new CloudError('CONFLICT', 'Trash entry changed. Refresh the trash list.');
    }
    if (action === 'delete') {
      // Cascades remove the Design metadata. Shelf content can be shared by other projects.
      await tx.query(`DELETE FROM design_projects WHERE ${where} AND deleted_at IS NOT NULL`, params);
    } else {
      // Older archive deletions may predate publication revocation.
      await stopPublicationOnProjectMove(tx, projectId);
      try {
        await tx.query(`UPDATE design_projects SET deleted_at = NULL, updated_at = NOW() WHERE ${where}`, params);
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === '23505') {
          throw new CloudError('CONFLICT', 'This archive has already been imported');
        }
        throw error;
      }
    }
    return { projectId, workspaceId, action, deletedAt: null };
  });
  if (actor.workspaceType === 'team' && action === 'trash') await deps.presence?.clear(input);
  return result;
}
