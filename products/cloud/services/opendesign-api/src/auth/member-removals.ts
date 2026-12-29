import type { TransactionalDb } from '../db/types.js';
import { validId } from './design-authorize.js';
import type { Identity } from './identity.js';
import type { MemberChange } from './members.js';
import { reconcilePlatformSessions } from './platform-session.js';

export interface RemovalOwner {
  authUserId: string;
  appUserId: string;
  workspaceId: string;
  workspaceMemberId: string;
}

interface RemovalAuthority {
  removedMembers(owner: RemovalOwner): Promise<ReadonlySet<string>>;
}

/** Trusted OIDC lookup only. Missed console events are replayed on the owner's next team visit. */
export function createRemovalReconciler(db: TransactionalDb, authority: RemovalAuthority | undefined,
  deliver: (event: MemberChange) => Promise<void>) {
  return async function reconcileMemberRemovals(identity: Identity): Promise<void> {
    const { workspace, authUserId, appUserId } = identity;
    if (!authority || workspace?.workspaceType !== 'team' || workspace.role !== 'owner' ||
        !['active', 'billing_past_due', 'locked'].includes(workspace.lifecycleState)) return;
    const { workspaceId, workspaceMemberId } = workspace;
    if (![authUserId, appUserId, workspaceId, workspaceMemberId].every(validId)) return;
    await reconcilePlatformSessions(db, workspaceId)
      .catch(() => console.warn('Platform session revocation pending'));
    try {
      // AMR records the old member ID, not the old user ID. Only use a unique, durable
      // member-to-user mapping on projects in that workspace. Never look up a rejoined member.
      const { rows } = await db.query<{ member_id: string; user_id: string }>(`
        SELECT owner_member_id AS member_id, MIN(owner_app_user_id) AS user_id
        FROM design_projects WHERE workspace_id = $1 AND owner_member_id <> $2 AND deleted_at IS NULL
        GROUP BY owner_member_id HAVING COUNT(DISTINCT owner_app_user_id) = 1`, [workspaceId, workspaceMemberId]);
      if (!rows.length) return;
      const removed = await authority.removedMembers({ authUserId, appUserId, workspaceId, workspaceMemberId });
      for (const { member_id: memberId, user_id: formerUser } of rows) {
        if (!removed.has(memberId) || !validId(formerUser) || formerUser === appUserId) continue;
        try {
          await deliver({ workspaceId, memberId, appUserId: formerUser, memberChange: 'removed',
            ownerMemberId: workspaceMemberId, ownerAppUserId: appUserId });
        } catch {
          // A failed transfer leaves ownership intact. Other cleanup can fail after transfer.
          console.warn('Member removal needs reconciliation');
        }
      }
    } catch {
      // A failed or unsupported evidence lookup must not block access to existing owner projects.
      console.warn('Member removal records unavailable');
    }
  };
}
