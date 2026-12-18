import { validId } from '../auth/design-authorize.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignProjectRecord, Queryable } from '../db/types.js';
import { stopPublicationOnProjectMove } from '../share/publication.js';
import type { CollabDeps, ProjectRef } from './projects.js';

type MoveInput = ProjectRef & { destinationWorkspaceId: unknown; requestId: unknown };
type MoveDeps = Pick<CollabDeps, 'db' | 'authorizeDesign' | 'presence'>;

function missing(): never {
  throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
}

async function receipt(tx: Queryable, projectId: string, requestId: string) {
  return (await tx.query<{
    app_user_id: string; source_workspace_id: string; source_member_id: string;
    destination_workspace_id: string; destination_member_id: string; destination_visibility: 'private' | 'team';
  }>('SELECT * FROM design_project_moves WHERE project_id = $1 AND request_id = $2', [projectId, requestId])).rows[0];
}

/** Move the ownership binding only. Versions and comments stay attached to the same project ID. */
export async function moveProject({ db, authorizeDesign, presence }: MoveDeps, input: MoveInput) {
  const { projectId, workspaceId, destinationWorkspaceId, requestId } = input;
  if (!validId(projectId) || !validId(workspaceId) || !validId(destinationWorkspaceId) ||
      !validId(requestId) || requestId.length > 256 || workspaceId === destinationWorkspaceId) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid project move');
  }
  const { context: actor } = await authorizeDesign({ operation: 'workspace.read', workspaceId });
  const result = await db.withTransaction(async tx => {
    const [row] = (await tx.query<DesignProjectRecord>(
      `SELECT * FROM design_projects WHERE project_id = $1 AND owner_app_user_id = $2
       AND workspace_id IN ($3, $4) AND deleted_at IS NULL FOR UPDATE`,
      [projectId, actor.appUserId, workspaceId, destinationWorkspaceId],
    )).rows;
    if (!row || row.owner_app_user_id !== actor.appUserId || actor.workspaceId !== workspaceId) missing();

    const prior = await receipt(tx, projectId, requestId);
    if (prior) {
      // A retry cannot authorize against the old project binding. Return only the caller's receipt.
      if (prior.app_user_id !== actor.appUserId || prior.source_workspace_id !== workspaceId ||
          prior.source_member_id !== actor.workspaceMemberId) missing();
      if (prior.destination_workspace_id !== destinationWorkspaceId ||
          row.workspace_id !== destinationWorkspaceId || row.owner_member_id !== prior.destination_member_id) {
        throw new CloudError('CONFLICT', 'Move request already used');
      }
      const { context: source } = await authorizeDesign({
        operation: 'workspace.read', workspaceId, expectedMemberId: prior.source_member_id, db: tx,
      });
      const { context: current } = await authorizeDesign({
        operation: 'workspace.read', workspaceId: destinationWorkspaceId, sourceWorkspaceId: workspaceId,
        expectedMemberId: prior.destination_member_id, db: tx,
      });
      if (source.workspaceId !== workspaceId || source.appUserId !== actor.appUserId ||
          source.workspaceMemberId !== prior.source_member_id ||
          current.workspaceId !== destinationWorkspaceId || current.appUserId !== actor.appUserId ||
          current.workspaceMemberId !== prior.destination_member_id ||
          source.effectiveWriteAccess !== 'writable' || current.effectiveWriteAccess !== 'writable') {
        throw new CloudError('WORKSPACE_FORBIDDEN', 'Workspace access changed');
      }
      return { projectId, workspaceId: destinationWorkspaceId, visibility: prior.destination_visibility, idempotentReplay: true };
    }

    if (row.workspace_id !== workspaceId || row.owner_member_id !== actor.workspaceMemberId) missing();
    const { context, targetContext: target } = await authorizeDesign({
      operation: 'project.move', db: tx, workspaceId, targetWorkspaceId: destinationWorkspaceId,
      expectedMemberId: actor.workspaceMemberId,
      project: {
        projectId, workspaceId, ownerMemberId: row.owner_member_id,
        visibility: row.visibility, projectMode: row.project_mode,
      },
    });
    if (!target || target.workspaceId !== destinationWorkspaceId || target.appUserId !== actor.appUserId ||
        !validId(target.workspaceMemberId) || context.workspaceId !== workspaceId ||
        context.workspaceMemberId !== row.owner_member_id || context.appUserId !== row.owner_app_user_id ||
        row.project_mode !== 'editable' || context.workspaceType === target.workspaceType ||
        context.effectiveWriteAccess !== 'writable' || target.effectiveWriteAccess !== 'writable') {
      throw new CloudError('FORBIDDEN', 'Project move denied');
    }
    // Changing the workspace never opts the owner into sharing with other members.
    const visibility = 'private' as const;
    await stopPublicationOnProjectMove(tx, projectId);
    const updated = await tx.query(
      `UPDATE design_projects SET workspace_id = $1, owner_member_id = $2, visibility = $3, updated_at = NOW()
       WHERE project_id = $4 AND workspace_id = $5 AND owner_member_id = $6 AND deleted_at IS NULL RETURNING project_id`,
      [destinationWorkspaceId, target.workspaceMemberId, visibility, projectId, workspaceId, context.workspaceMemberId],
    ).catch((error: unknown) => {
      // Concurrent imports and restores also compete for this partial unique index.
      if (error instanceof Error && 'code' in error && error.code === '23505' &&
          'constraint' in error && error.constraint === 'design_projects_archive') {
        throw new CloudError('CONFLICT', 'This archive has already been imported in the destination workspace');
      }
      throw error;
    });
    if (!updated.rows.length) missing();
    await tx.query(
      `INSERT INTO design_project_moves
       (project_id, request_id, app_user_id, source_workspace_id, source_member_id,
        destination_workspace_id, destination_member_id, destination_visibility)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [projectId, requestId, context.appUserId, workspaceId, context.workspaceMemberId,
        destinationWorkspaceId, target.workspaceMemberId, visibility],
    );
    return { projectId, workspaceId: destinationWorkspaceId, visibility, idempotentReplay: false };
  });
  if (actor.workspaceType === 'team' && !result.idempotentReplay) await presence?.clear(input);
  return result;
}
