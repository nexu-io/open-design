import { randomUUID } from 'node:crypto';
import { computeProjectCapabilities, type DesignAuthContext, type ProjectAccess } from '../contracts/auth.js';
import { CloudError } from '../contracts/errors.js';
import type { DesignCommentRecord, DesignCommentStatus, DesignProjectRecord, Queryable } from '../db/types.js';
import {
  commentPreviewPath, decodeCommentPreviewDataUrl, extractAnchorSlideIndex,
  isCommentStale, isDesignCommentStatus, MAX_COMMENT_ANCHOR_BYTES, renderCloudCommentFallbackSvg,
} from './comment-preview.js';
import { readProject, type CollabDeps, type ProjectRef } from './projects.js';

type CommentRef = ProjectRef & { commentId: string };

const MAX_BATCH_COMMENT_IDS = 50;
const MAX_BATCH_INPUT_IDS = MAX_BATCH_COMMENT_IDS * 4;
const COMMENT_SELECT_COLUMNS =
  'comment_id, project_id, author_app_user_id, author_member_id, author_display_name, ' +
  'file_path, anchor, body, status, shelf_revision, ' +
  '(preview_png IS NOT NULL) AS has_preview, created_at, updated_at';

function compareCodepoint(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function required<T>(row?: T): T {
  if (!row) throw new CloudError('NOT_FOUND', 'Comment not found');
  return row;
}

function isCommentAuthor(ctx: DesignAuthContext, row: DesignCommentRecord) {
  return row.author_app_user_id === ctx.appUserId && row.author_member_id === ctx.workspaceMemberId;
}

function canEditCommentBody(ctx: DesignAuthContext, project: ProjectAccess, row: DesignCommentRecord) {
  const caps = computeProjectCapabilities(ctx, project);
  return caps.canComment && isCommentAuthor(ctx, row);
}

function canManageComment(ctx: DesignAuthContext, project: ProjectAccess, row: DesignCommentRecord) {
  const caps = computeProjectCapabilities(ctx, project);
  return caps.canComment && (isCommentAuthor(ctx, row) || caps.canManageProject);
}

function comment(
  ctx: DesignAuthContext,
  project: ProjectAccess & { workspaceId: string },
  row: DesignCommentRecord,
  headRevision: string,
) {
  return {
    projectId: row.project_id,
    commentId: row.comment_id,
    authorMemberId: row.author_member_id,
    authorAppUserId: row.author_app_user_id,
    authorDisplayName: row.author_display_name,
    filePath: row.file_path,
    anchor: row.anchor,
    body: row.body,
    status: row.status,
    shelfRevision: row.shelf_revision,
    sourceRevision: row.shelf_revision,
    hasPreview: Boolean(row.has_preview),
    previewUrl: commentPreviewPath(row.project_id, row.comment_id, project.workspaceId),
    isStale: isCommentStale(row.shelf_revision, headRevision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canManage: canManageComment(ctx, project, row),
    canEdit: canEditCommentBody(ctx, project, row),
  };
}

export async function listComments(deps: CollabDeps, input: ProjectRef) {
  return deps.db.withTransaction(async tx => {
    const { row: projectRow, project, context } = await readProject(deps, input, tx);
    const { rows } = await tx.query<DesignCommentRecord>(
      `SELECT ${COMMENT_SELECT_COLUMNS} FROM design_project_comments WHERE project_id = $1 ORDER BY created_at ASC, comment_id ASC`,
      [project.projectId],
    );
    return rows.map(row => comment(context, project, row, projectRow.head_revision));
  });
}

function body(value: string) {
  if (!value.trim()) throw new CloudError('INVALID_ARGUMENT', 'Comment body required');
  return value;
}

export async function createComment(deps: CollabDeps, input: ProjectRef & {
  body: string; filePath?: string; anchor?: Record<string, unknown>; previewDataUrl?: unknown;
}) {
  return deps.db.withTransaction(async tx => {
    // Authorize before decoding preview PNGs or serializing anchors to prevent pre-auth allocation DoS.
    const { row, project } = await readProject(deps, input, tx);
    const { context } = await deps.authorizeDesign({
      operation: 'project.comment', db: tx, workspaceId: project.workspaceId, project,
    });
    const commentBody = body(input.body);
    const anchorJson = JSON.stringify(input.anchor ?? {});
    if (Buffer.byteLength(anchorJson, 'utf8') > MAX_COMMENT_ANCHOR_BYTES) {
      throw new CloudError('PAYLOAD_TOO_LARGE', `Comment anchor exceeds ${MAX_COMMENT_ANCHOR_BYTES} bytes`);
    }
    const previewPng = decodeCommentPreviewDataUrl(input.previewDataUrl);
    const name = await deps.resolveDisplayName?.(context) ?? context.displayName ?? context.workspaceMemberId;
    const { rows } = await tx.query<DesignCommentRecord>(
      `INSERT INTO design_project_comments
        (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
         file_path, anchor, body, shelf_revision, preview_png)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${COMMENT_SELECT_COLUMNS}`,
      [randomUUID(), project.projectId, context.appUserId, context.workspaceMemberId, name,
        input.filePath ?? row.entry_path, anchorJson, commentBody,
        row.head_revision, previewPng],
    );
    return comment(context, project, required(rows[0]), row.head_revision);
  });
}

export interface CommentPreviewResult {
  body: Buffer;
  contentType: 'image/png' | 'image/svg+xml; charset=utf-8';
  slideIndex?: number;
}

export async function getCommentPreview(deps: CollabDeps, input: CommentRef): Promise<CommentPreviewResult> {
  const { project } = await readProject(deps, input);
  await deps.authorizeDesign({
    operation: 'project.preview', workspaceId: project.workspaceId, project,
  });
  const { rows } = await deps.db.query<Pick<
    DesignCommentRecord,
    'comment_id' | 'file_path' | 'anchor' | 'shelf_revision' | 'preview_png'
  >>(
    'SELECT comment_id, file_path, anchor, shelf_revision, preview_png FROM design_project_comments WHERE project_id = $1 AND comment_id = $2',
    [project.projectId, input.commentId],
  );
  const row = required(rows[0]);
  const slideIndex = extractAnchorSlideIndex(row.anchor);
  if (row.preview_png && row.preview_png.length > 0) {
    return {
      body: Buffer.from(row.preview_png),
      contentType: 'image/png',
      ...(slideIndex !== undefined && { slideIndex }),
    };
  }
  return {
    body: renderCloudCommentFallbackSvg({
      filePath: row.file_path,
      sourceRevision: row.shelf_revision,
      anchor: row.anchor,
    }),
    contentType: 'image/svg+xml; charset=utf-8',
    ...(slideIndex !== undefined && { slideIndex }),
  };
}

async function manage(deps: CollabDeps, input: CommentRef, tx: Queryable) {
  const { row: projectRow, project, context: actor } = await readProject(deps, input, tx);
  const { rows } = await tx.query<DesignCommentRecord>(
    `SELECT ${COMMENT_SELECT_COLUMNS} FROM design_project_comments WHERE project_id = $1 AND comment_id = $2`,
    [project.projectId, input.commentId],
  );
  const row = required(rows[0]);
  if (!canManageComment(actor, project, row)) throw new CloudError('FORBIDDEN', 'Cannot manage this comment');
  const { context } = await deps.authorizeDesign({
    operation: 'comment.manage', db: tx, workspaceId: project.workspaceId, project,
    expectedMemberId: actor.workspaceMemberId, commentId: input.commentId, commentAuthorMemberId: row.author_member_id,
  });
  if (context.appUserId !== actor.appUserId) throw new CloudError('FORBIDDEN', 'Comment actor changed');
  return { context, project, row, headRevision: projectRow.head_revision };
}

export async function updateComment(deps: CollabDeps, input: CommentRef & {
  body?: string; status?: DesignCommentStatus;
}) {
  return deps.db.withTransaction(async tx => {
    const { context, project, row, headRevision } = await manage(deps, input, tx);
    if (input.body === undefined && input.status === undefined) {
      throw new CloudError('INVALID_ARGUMENT', 'Comment changes required');
    }
    if (input.body !== undefined && !isCommentAuthor(context, row)) {
      throw new CloudError('FORBIDDEN', 'Only the comment author can edit the comment body');
    }
    if (input.status !== undefined && !isDesignCommentStatus(input.status)) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
    }
    const { rows } = await tx.query<DesignCommentRecord>(
      `UPDATE design_project_comments SET body = COALESCE($3, body), status = COALESCE($4, status),
         updated_at = NOW() WHERE project_id = $1 AND comment_id = $2 RETURNING ${COMMENT_SELECT_COLUMNS}`,
      [project.projectId, input.commentId, input.body === undefined ? null : body(input.body), input.status ?? null],
    );
    return comment(context, project, required(rows[0]), headRevision);
  });
}

export async function batchUpdateCommentsStatus(deps: CollabDeps, input: ProjectRef & {
  commentIds: readonly string[]; status: DesignCommentStatus;
}) {
  if (!isDesignCommentStatus(input.status)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
  }
  if (!Array.isArray(input.commentIds) || input.commentIds.length === 0) {
    throw new CloudError('INVALID_ARGUMENT', 'commentIds must be a non-empty array');
  }
  if (input.commentIds.length > MAX_BATCH_INPUT_IDS) {
    throw new CloudError('INVALID_ARGUMENT', `Cannot update more than ${MAX_BATCH_COMMENT_IDS} comments at once`);
  }
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.commentIds) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid commentId in commentIds');
    }
    const id = raw.trim();
    if (!seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
      if (uniqueIds.length > MAX_BATCH_COMMENT_IDS) {
        throw new CloudError('INVALID_ARGUMENT', `Cannot update more than ${MAX_BATCH_COMMENT_IDS} comments at once`);
      }
    }
  }
  uniqueIds.sort(compareCodepoint);

  return deps.db.withTransaction(async tx => {
    const { project, context: actor } = await readProject(deps, input, tx);
    const placeholders = uniqueIds.map((_, i) => `$${i + 2}`).join(', ');
    const { rows: existing } = await tx.query<DesignCommentRecord>(
      `SELECT ${COMMENT_SELECT_COLUMNS} FROM design_project_comments
       WHERE project_id = $1 AND comment_id IN (${placeholders})`,
      [project.projectId, ...uniqueIds],
    );
    if (existing.length !== uniqueIds.length) {
      throw new CloudError('NOT_FOUND', 'Comment not found');
    }
    for (const row of existing) {
      if (!canManageComment(actor, project, row)) {
        throw new CloudError('FORBIDDEN', 'Cannot manage one or more selected comments');
      }
    }

    // canManageComment only admits the author or the project owner, so one comment.manage
    // authorization covers the whole batch; re-verify project and comment invariants under locks.
    const representative = existing[0]!;
    const { context: verifiedContext } = await deps.authorizeDesign({
      operation: 'comment.manage', db: tx, workspaceId: project.workspaceId, project,
      expectedMemberId: actor.workspaceMemberId,
      commentId: representative.comment_id,
      commentAuthorMemberId: representative.author_member_id,
    });
    if (verifiedContext.appUserId !== actor.appUserId) {
      throw new CloudError('FORBIDDEN', 'Comment actor changed');
    }

    const updatePlaceholders = uniqueIds.map((_, i) => `$${i + 3}`).join(', ');
    const { rows: projRows } = await tx.query<Pick<
      DesignProjectRecord,
      'project_id' | 'workspace_id' | 'owner_member_id' | 'visibility' | 'project_mode' | 'head_revision' | 'deleted_at'
    >>(
      `SELECT project_id, workspace_id, owner_member_id, visibility, project_mode, head_revision, deleted_at
       FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR SHARE`,
      [project.projectId, project.workspaceId],
    );
    const lockedProject = projRows[0];
    if (!lockedProject || lockedProject.deleted_at != null) {
      throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
    }
    const lockedAccess = {
      projectId: lockedProject.project_id,
      workspaceId: lockedProject.workspace_id,
      ownerMemberId: lockedProject.owner_member_id,
      visibility: lockedProject.visibility,
      projectMode: lockedProject.project_mode,
    };
    if (lockedAccess.ownerMemberId !== verifiedContext.workspaceMemberId && lockedAccess.visibility !== 'team') {
      throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
    }
    if (lockedAccess.projectMode !== 'editable') {
      throw new CloudError('FORBIDDEN', 'Archived project is read-only');
    }

    // Lock target comments in deterministic codepoint order to avoid lock-order deadlocks.
    const { rows: lockedComments } = await tx.query<DesignCommentRecord>(
      `SELECT ${COMMENT_SELECT_COLUMNS} FROM design_project_comments
       WHERE project_id = $1 AND comment_id IN (${placeholders})
       ORDER BY comment_id ASC FOR UPDATE`,
      [project.projectId, ...uniqueIds],
    );
    if (lockedComments.length !== uniqueIds.length) {
      throw new CloudError('NOT_FOUND', 'Comment not found');
    }
    for (const row of lockedComments) {
      if (!canManageComment(verifiedContext, lockedAccess, row)) {
        throw new CloudError('FORBIDDEN', 'Cannot manage one or more selected comments');
      }
    }

    const { rows } = await tx.query<DesignCommentRecord>(
      `UPDATE design_project_comments SET status = $2, updated_at = NOW()
       WHERE project_id = $1 AND comment_id IN (${updatePlaceholders})
       RETURNING ${COMMENT_SELECT_COLUMNS}`,
      [project.projectId, input.status, ...uniqueIds],
    );
    if (rows.length !== uniqueIds.length) {
      throw new CloudError('NOT_FOUND', 'Comment not found');
    }
    rows.sort((a, b) => {
      const timeDiff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      if (!Number.isNaN(timeDiff) && timeDiff !== 0) return timeDiff;
      return compareCodepoint(a.comment_id, b.comment_id);
    });
    return {
      updatedIds: rows.map(row => row.comment_id),
      comments: rows.map(row => comment(verifiedContext, lockedAccess, row, lockedProject.head_revision)),
    };
  });
}

export async function deleteComment(deps: CollabDeps, input: CommentRef) {
  return deps.db.withTransaction(async tx => {
    const { project } = await manage(deps, input, tx);
    const { rows } = await tx.query<Pick<DesignCommentRecord, 'comment_id'>>(
      'DELETE FROM design_project_comments WHERE project_id = $1 AND comment_id = $2 RETURNING comment_id',
      [project.projectId, input.commentId],
    );
    return { commentId: required(rows[0]).comment_id };
  });
}
