import { DesignAccessError, validId } from '../auth/design-authorize.js';
import type { MemberChange } from '../auth/members.js';
import type { TransactionalDb } from '../db/types.js';

/**
 * Only for a server-confirmed AMR removal, with the former member's pre-removal identity
 * and the single active owner's post-removal identity. Never bind to an HTTP request body.
 * A directory hint, failed lookup, demotion or workspace deletion is insufficient.
 */
export async function transferRemovedMemberProjects(db: TransactionalDb, change: MemberChange) {
  const { workspaceId, memberId, appUserId, ownerMemberId, ownerAppUserId } = change;
  if (change.memberChange !== 'removed' ||
      ![workspaceId, memberId, appUserId, ownerMemberId, ownerAppUserId].every(validId) ||
      memberId === ownerMemberId || appUserId === ownerAppUserId) {
    throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Confirmed removal and current workspace owner required');
  }
  return db.withTransaction(async tx => {
    // Move only ownership metadata. Historical authors, private conversations, visibility, Shelf
    // revisions and published snapshots have separate identities and must not follow the member.
    // An owner may already have imported the same archive. Retain the original key as a
    // prefix in that case, with a suffix that can never match a new import's SHA-256 digest.
    const { rows } = await tx.query<{ project_id: string }>(`
      UPDATE design_projects AS p SET owner_member_id = $4, owner_app_user_id = $5, updated_at = NOW(),
        source_archive_key = CASE WHEN p.source_archive_key IS NOT NULL AND EXISTS (
          SELECT 1 FROM design_projects d WHERE d.workspace_id = $1 AND d.owner_member_id = $4
            AND d.source_archive_key = p.source_archive_key AND d.deleted_at IS NULL
        ) THEN p.source_archive_key || ':transferred:' || p.project_id || ':' ELSE p.source_archive_key END
      WHERE p.workspace_id = $1 AND p.owner_member_id = $2 AND p.owner_app_user_id = $3
        AND p.deleted_at IS NULL
      RETURNING project_id`, [workspaceId, memberId, appUserId, ownerMemberId, ownerAppUserId]);
    for (let i = 0; i < rows.length; i += 500) {
      const ids = rows.slice(i, i + 500).map(row => row.project_id);
      const params = ids.map((_, index) => '$' + (index + 4)).join(',');
      await tx.query(`UPDATE design_publications SET owner_member_id = $3
        WHERE workspace_id = $1 AND owner_member_id = $2 AND project_id IN (${params})`,
      [workspaceId, memberId, ownerMemberId, ...ids]);
    }
    return { transferred: rows.length };
  });
}
