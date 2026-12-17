import type { DesignResources } from './design-authorize.js';

/** Use the storage handler's connection, including for rechecks under its write lock. */
interface Queryable {
  query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): Promise<{ rows: T[] }>;
}

export function createProjectAccess(db: Queryable): DesignResources {
  return {
    async project(workspaceId, projectId) {
      const { rows } = await db.query<{
        ownerMemberId: string; visibility: 'private' | 'team'; mode: 'editable' | 'archived';
      }>(`SELECT owner_member_id AS "ownerMemberId", visibility, project_mode AS mode
         FROM design_projects WHERE workspace_id = $1 AND project_id = $2 AND deleted_at IS NULL`,
      [workspaceId, projectId]);
      return rows[0] ?? null;
    },
    async commentAuthor(workspaceId, projectId, commentId) {
      const { rows } = await db.query<{ author: string }>(
        `SELECT c.author_member_id AS author FROM design_project_comments c
         JOIN design_projects p ON c.project_id = p.project_id
         WHERE p.workspace_id = $1 AND p.project_id = $2 AND c.comment_id = $3 AND p.deleted_at IS NULL`,
        [workspaceId, projectId, commentId],
      );
      return rows[0]?.author ?? null;
    },
  };
}
