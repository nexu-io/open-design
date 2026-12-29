import { createHash } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import type { Queryable } from '../db/types.js';
import { parseShelfDigest } from '../shelf/digest.js';
import { createDesignAuthorize, DesignAccessError, validId, type DesignAuthority } from './design-authorize.js';
import { livePlatformIdentity, type CheckPlatformSource } from './platform-session.js';
import { liveBrowserIdentity, type Session } from './session.js';

export interface PrivatePreviewTarget {
  workspaceId: string;
  projectId: string;
  versionId: string;
  /** Decoded, exact path inside the selected version's manifest. */
  path: string;
}

interface PreviewOptions {
  db: Queryable;
  authority?: DesignAuthority;
  /** Dedicated random server secret, independent of public links and browser sessions. */
  secret: string;
  now?: () => number;
  checkPlatform?: CheckPlatformSource;
  checkOpenGameSession?: (sessionId: string) => Promise<boolean>;
}

type Viewer = Pick<Session, 'id' | 'authUserId' | 'appUserId' | 'credentialRevision'>;
type Snapshot = {
  ownerMemberId: string;
  visibility: 'private' | 'team';
  mode: 'editable' | 'archived';
  shelfProjectId: string;
  revision: string;
  sizeBytes: number;
  blobSha256: string;
};

const audience = 'design-private-preview-v1';
const lifetime = 120;
const maxLength = 8192;

function invalid(): never {
  throw new DesignAccessError('UNAUTHORIZED', 'Invalid private preview credential');
}

function checkedTarget({ workspaceId, projectId, versionId, path }: PrivatePreviewTarget) {
  if (![workspaceId, projectId, versionId, path].every(validId) ||
      /[\\:]/.test(path) || !path.split('/').every(validId)) {
    throw new DesignAccessError('INVALID_ARGUMENT', 'Invalid preview resource');
  }
  return { workspaceId, projectId, versionId, path };
}

/** Issue on the authenticated app origin. Verify every isolated GET/HEAD, including subresources,
 * before serving with private, no-store. Never forward cookies or expose the internal Shelf locator.
 */
export function createPrivatePreview({ db, authority, secret, checkPlatform, checkOpenGameSession, now = Date.now }: PreviewOptions) {
  if (!secret || Buffer.byteLength(secret.trim()) < 32) throw new Error('Private preview secret required');
  const key = createHash('sha256').update(audience).update('\0').update(secret).digest();

  async function resolve(viewer: Viewer, target: PrivatePreviewTarget, expectedMemberId?: string) {
    const { id, authUserId, appUserId, credentialRevision } = viewer;
    if (![id, authUserId, appUserId, credentialRevision].every(validId)) invalid();
    const { workspaceId, projectId, versionId, path } = target;
    const mounted = id.startsWith('platform:');
    const opengame = id.startsWith('opengame:');
    if (opengame) {
      if (!checkOpenGameSession || !(await checkOpenGameSession(id))) invalid();
    } else {
      const platform = mounted && await livePlatformIdentity(db, id, workspaceId, checkPlatform, false);
      if (mounted && (!platform || platform.workspaceMemberId !== expectedMemberId)) invalid();
      const live = mounted ? platform : await liveBrowserIdentity(db, id);
      if (!live || live.id !== id || live.appUserId !== appUserId || live.authUserId !== authUserId ||
          live.credentialRevision !== credentialRevision) invalid();
    }

    // Load project visibility and the exact immutable resource together, after the live session check.
    let snapshot: Snapshot | undefined;
    const loadSnapshot = async () => {
      const result = await db.query<Snapshot>(`SELECT p.owner_member_id AS "ownerMemberId",
        p.visibility, p.project_mode AS mode, p.shelf_project_id AS "shelfProjectId",
        v.shelf_revision AS revision, f->'sizeBytes' AS "sizeBytes", f->>'blobSha256' AS "blobSha256"
        FROM design_projects p JOIN design_project_versions v ON v.project_id = p.project_id
        CROSS JOIN LATERAL jsonb_array_elements(v.files_manifest) AS f
        WHERE p.workspace_id = $1 AND p.project_id = $2 AND p.deleted_at IS NULL
          AND v.version_id = $3 AND f->>'path' = $4 LIMIT 2`, [workspaceId, projectId, versionId, path]);
      snapshot = result.rows.length === 1 ? result.rows[0] : undefined;
      return snapshot ?? null;
    };

    let memberId: string;
    if (authority) {
      const authorize = createDesignAuthorize({
        authUserId, appUserId, workspaceId,
        allows: req => req.action === 'project.preview' && req.workspaceId === workspaceId && req.projectId === projectId,
      }, authority, {
        project: loadSnapshot,
        async commentAuthor() { return null; },
      });
      const { context } = await authorize({ action: 'project.preview', workspaceId, projectId,
        ...(expectedMemberId !== undefined && { expectedMemberId }) });
      memberId = context.workspaceMemberId;
    } else if (opengame) {
      const loaded = await loadSnapshot();
      if (!loaded) throw new DesignAccessError('NOT_FOUND', 'Preview file unavailable');
      const effectiveMember = expectedMemberId || appUserId;
      if (loaded.ownerMemberId !== effectiveMember && loaded.visibility !== 'team') {
        throw new DesignAccessError('FORBIDDEN', 'Preview access denied');
      }
      memberId = effectiveMember;
    } else {
      invalid();
    }
    if (!snapshot || !validId(snapshot.shelfProjectId) || !validId(snapshot.blobSha256) ||
        !/^[1-9]\d*$/.test(snapshot.revision) || !Number.isSafeInteger(snapshot.sizeBytes) || snapshot.sizeBytes < 0) {
      throw new DesignAccessError('NOT_FOUND', 'Preview file unavailable');
    }
    const digest = parseShelfDigest(snapshot.blobSha256);
    if (!digest) invalid();
    return { snapshot: { ...snapshot, blobSha256: digest }, memberId };
  }

  return {
    /** The server must pass the session from Sessions.read, never user-provided identity fields. */
    async issue(session: Session, input: PrivatePreviewTarget, expectedMemberId?: string) {
      const target = checkedTarget(input);
      const { id, authUserId, appUserId, credentialRevision } = session;
      const viewer = { id, authUserId, appUserId, credentialRevision };
      const { memberId, snapshot } = await resolve(viewer, target, expectedMemberId);
      const { shelfProjectId, revision, blobSha256, sizeBytes } = snapshot;
      const issued = Math.floor(now() / 1000);
      const token = await new EncryptJWT({ ...viewer, ...target, memberId, shelfProjectId, revision, blobSha256, sizeBytes })
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', typ: audience })
        .setAudience(audience).setIssuedAt(issued).setExpirationTime(issued + lifetime).encrypt(key);
      if (token.length > maxLength) throw new DesignAccessError('INVALID_ARGUMENT', 'Preview resource too long');
      return { token, expiresAt: (issued + lifetime) * 1000 };
    },

    async verify(token: string, expected?: PrivatePreviewTarget) {
      if (typeof token !== 'string' || token.length > maxLength || token.split('.').length !== 5 ||
          token.split('.').some(part => Buffer.from(part, 'base64url').toString('base64url') !== part)) invalid();
      const { payload } = await jwtDecrypt(token, key, {
        audience, typ: audience, keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
        requiredClaims: ['exp', 'iat'], maxTokenAge: lifetime, currentDate: new Date(now()),
      }).catch(invalid);
      const { id, authUserId, appUserId, credentialRevision, memberId, workspaceId, projectId, versionId, path } = payload;
      if (!validId(id) || !validId(authUserId) || !validId(appUserId) || !validId(credentialRevision) ||
          !validId(memberId) || !validId(workspaceId) || !validId(projectId) || !validId(versionId) || !validId(path)) invalid();
      if (expected && (expected.workspaceId !== workspaceId || expected.projectId !== projectId ||
          expected.versionId !== versionId || expected.path !== path)) invalid();
      const { snapshot } = await resolve({ id, authUserId, appUserId, credentialRevision },
        checkedTarget({ workspaceId, projectId, versionId, path }), memberId);
      const { shelfProjectId, revision, blobSha256, sizeBytes } = snapshot;
      if (shelfProjectId !== payload.shelfProjectId || revision !== payload.revision ||
          blobSha256 !== parseShelfDigest(payload.blobSha256) ||
          sizeBytes !== payload.sizeBytes || !payload.exp || now() >= payload.exp * 1000) invalid();
      return { projectId: shelfProjectId, revision, path, sizeBytes };
    },
  };
}
