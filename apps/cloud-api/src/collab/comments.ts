import { randomUUID } from 'node:crypto';
import { computeProjectCapabilities, type DesignAuthContext, type ProjectAccess } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignCommentRecord, Queryable } from '../db/types.js';
import { readProject, type CollabDeps, type ProjectRef } from './projects.js';

type CommentRef = ProjectRef & { commentId: string };

function required(row?: DesignCommentRecord) {
  if (!row) throw new CloudError('NOT_FOUND', 'Comment not found');
  return row;
}

function canManageComment(ctx: DesignAuthContext, project: ProjectAccess, row: DesignCommentRecord) {
  const caps = computeProjectCapabilities(ctx, project);
  const author = row.author_app_user_id === ctx.appUserId && row.author_member_id === ctx.workspaceMemberId;
  return caps.canComment && (author || caps.canManageProject);
}

function comment(ctx: DesignAuthContext, project: ProjectAccess, row: DesignCommentRecord) {
  return {
    projectId: row.project_id, commentId: row.comment_id,
    authorMemberId: row.author_member_id, authorAppUserId: row.author_app_user_id,
    authorDisplayName: row.author_display_name, filePath: row.file_path, anchor: row.anchor,
    body: row.body, status: row.status, shelfRevision: row.shelf_revision,
    createdAt: row.created_at, updatedAt: row.updated_at,
    canManage: canManageComment(ctx, project, row),
  };
}

export async function listComments(deps: CollabDeps, input: ProjectRef) {
  return deps.db.withTransaction(async tx => {
    const { project, context } = await readProject(deps, input, tx);
    const { rows } = await tx.query<DesignCommentRecord>(
      'SELECT * FROM design_project_comments WHERE project_id = $1 ORDER BY created_at ASC, comment_id ASC',
      [project.projectId],
    );
    return rows.map(row => comment(context, project, row));
  });
}

function body(value: string) {
  if (!value.trim()) throw new CloudError('INVALID_ARGUMENT', 'Comment body required');
  return value;
}

export async function createComment(deps: CollabDeps, input: ProjectRef & {
  body: string; filePath?: string; anchor?: Record<string, unknown>;
}) {
  return deps.db.withTransaction(async tx => {
    const { row, project } = await readProject(deps, input, tx);
    const { context } = await deps.authorizeDesign({
      operation: 'project.comment', db: tx, workspaceId: project.workspaceId, project,
    });
    const name = await deps.resolveDisplayName?.(context) ?? context.workspaceMemberId;
    const { rows } = await tx.query<DesignCommentRecord>(
      `INSERT INTO design_project_comments
        (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
         file_path, anchor, body, shelf_revision) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [randomUUID(), project.projectId, context.appUserId, context.workspaceMemberId, name,
        input.filePath ?? row.entry_path, JSON.stringify(input.anchor ?? {}), body(input.body), row.head_revision],
    );
    return comment(context, project, required(rows[0]));
  });
}

async function manage(deps: CollabDeps, input: CommentRef, tx: Queryable) {
  const { project, context: actor } = await readProject(deps, input, tx);
  const { rows } = await tx.query<DesignCommentRecord>(
    'SELECT * FROM design_project_comments WHERE project_id = $1 AND comment_id = $2',
    [project.projectId, input.commentId],
  );
  const row = required(rows[0]);
  if (!canManageComment(actor, project, row)) throw new CloudError('FORBIDDEN', 'Cannot manage this comment');
  const { context } = await deps.authorizeDesign({
    operation: 'comment.manage', db: tx, workspaceId: project.workspaceId, project,
    expectedMemberId: actor.workspaceMemberId, commentId: input.commentId, commentAuthorMemberId: row.author_member_id,
  });
  if (context.appUserId !== actor.appUserId) throw new CloudError('FORBIDDEN', 'Comment actor changed');
  return { context, project };
}

export async function updateComment(deps: CollabDeps, input: CommentRef & {
  body?: string; status?: DesignCommentRecord['status'];
}) {
  return deps.db.withTransaction(async tx => {
    const { context, project } = await manage(deps, input, tx);
    if (input.body === undefined && input.status === undefined) {
      throw new CloudError('INVALID_ARGUMENT', 'Comment changes required');
    }
    const { rows } = await tx.query<DesignCommentRecord>(
      `UPDATE design_project_comments SET body = COALESCE($3, body), status = COALESCE($4, status),
         updated_at = NOW() WHERE project_id = $1 AND comment_id = $2 RETURNING *`,
      [project.projectId, input.commentId, input.body === undefined ? null : body(input.body), input.status ?? null],
    );
    return comment(context, project, required(rows[0]));
  });
}

export async function deleteComment(deps: CollabDeps, input: CommentRef) {
  return deps.db.withTransaction(async tx => {
    const { project } = await manage(deps, input, tx);
    const { rows } = await tx.query<DesignCommentRecord>(
      'DELETE FROM design_project_comments WHERE project_id = $1 AND comment_id = $2 RETURNING *',
      [project.projectId, input.commentId],
    );
    return { commentId: required(rows[0]).comment_id };
  });
}
