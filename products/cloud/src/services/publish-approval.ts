import { sha256Canonical } from '../../shared/idempotency-key.ts';
import type { GamePublication } from './game-publication-store.ts';
import type { Redis } from 'ioredis';
import { PublishApprovals, type PublishApproval, type PublishApprovalStore } from '../../shared/publish-approval.ts';
import { hasMinRole, hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';

const transition = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl <= 0 then return 0 end
  if ARGV[2] == '' then return redis.call('DEL', KEYS[1]) end
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ttl)
  return 1
`;

export class RedisPublishApprovalStore implements PublishApprovalStore {
  private readonly redis: Pick<Redis, 'set' | 'get' | 'eval'>;

  constructor(redis: Pick<Redis, 'set' | 'get' | 'eval'>) {
    this.redis = redis;
  }

  private key(id: string) {
    return 'om:publish-approval:' + id;
  }

  async create(id: string, record: PublishApproval) {
    const ttl = record.expiresAt - Date.now();
    if (ttl <= 0 || !await this.redis.set(this.key(id), JSON.stringify(record), 'PX', ttl, 'NX')) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Unable to create a publish approval.', { applied: false });
    }
  }

  async read(id: string): Promise<PublishApproval | undefined> {
    const value = await this.redis.get(this.key(id));
    return value ? JSON.parse(value) as PublishApproval : undefined;
  }

  async replace(id: string, expected: PublishApproval, next?: PublishApproval) {
    return (await this.redis.eval(transition, 1, this.key(id), JSON.stringify(expected), next ? JSON.stringify(next) : '')) === 1;
  }
}

export function cloudPublishIdentity(auth: AuthContext) {
  return { user: auth.userId, workspace: auth.workspaceId };
}

/** In the explicitly insecure local development mode, browser access uses the dev tenant instead of a session cookie. */
export function isCloudPublishBrowserActor(auth: AuthContext, authorization: string | undefined) {
  return authorization === undefined && (auth.authMethod === 'session_cookie'
    || (auth.authMode === 'dev' && auth.authMethod === 'dev_bypass'));
}

export function cloudPublicationDigest(row: GamePublication | null) {
  return sha256Canonical(row ? [row.id, row.slug, row.workspaceId, row.status, row.version, row.frozenRevision] : null);
}

export function cloudPublicationGate(
  approvals: PublishApprovals | undefined, auth: AuthContext, kind: 'game' | 'motion' | 'design' | 'html',
) {
  if (!hasScope(auth, 'projects:write') || !hasMinRole(auth, 'editor')
    || (auth.effectiveWriteAccess && auth.effectiveWriteAccess !== 'writable')
    || auth.authMethod === 'preview_token' || (auth.authMethod === 'pilot_turn' && kind !== 'html')) {
    throw new CloudError('FORBIDDEN', 'This account cannot publish this project.', { applied: false });
  }
  if (!approvals) throw new CloudError('SERVICE_UNAVAILABLE', 'Publication approval is unavailable.', { applied: false });
  return approvals;
}

export async function requireCloudPublishApproval(
  approvals: PublishApprovals | undefined, origin: string, auth: AuthContext, kind: 'game' | 'motion' | 'design',
  project: string, mode: 'publish' | 'resume' | 'new_link' | 'stop', revision?: string, approvalId?: unknown,
  selectPublication?: () => Promise<{ digest: string; publication?: string; revision?: string }>,
) {
  const gate = cloudPublicationGate(approvals, auth, kind);
  const selection = await selectPublication?.();
  const expectedRevision = revision ?? selection?.revision;
  if (revision !== undefined && selection?.revision !== undefined && revision !== selection.revision) {
    throw new CloudError('REVISION_CONFLICT', 'The selected content revision is no longer current.', { applied: false });
  }
  const required = await gate.require(origin, {
    ...cloudPublishIdentity(auth), project, kind, action: mode === 'stop' ? 'unpublish' : 'deploy',
    parameters: { mode, revision: expectedRevision, publication: selection?.publication, publicationDigest: selection?.digest },
  }, approvalId);
  return { required, expectedRevision, expectedPublication: selection?.digest };
}
