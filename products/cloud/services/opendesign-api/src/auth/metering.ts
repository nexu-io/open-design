import { createHash } from 'node:crypto';
import { CloudError } from '../contracts/errors.js';
import { httpUrl } from './common.js';
import type { DesignAuthContext, DesignBillingScope } from './design-auth-context.js';
import { validId } from './design-authorize.js';

const grants = '/api/internal/pilot/authorizations';
const media = {
  image: 'images/generations', image_edits: 'images/edits', video: 'videos/tasks',
  audio_speech: 'audio/speech', audio_music: 'audio/music', audio_sound_effects: 'audio/sound-effects',
  '3d_generations': '3d/tasks', world_generations: 'worlds/tasks',
} as const;

export interface DesignPilotGrant {
  readonly id: string;
  readonly actor: string;
  readonly workspace: string;
  readonly token: string;
  readonly expires: string;
  readonly scope: DesignBillingScope;
}

export interface DesignMediaInput {
  readonly operation: keyof typeof media;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface DesignMediaTask {
  readonly taskId: string;
  readonly operation: DesignMediaInput['operation'];
  readonly scope: DesignBillingScope;
}

export interface DesignMetering {
  issuePilotGrant(scope: DesignBillingScope): Promise<DesignPilotGrant>;
  renewPilotGrant(scope: DesignBillingScope, grant: DesignPilotGrant): Promise<DesignPilotGrant>;
  revokePilotGrant(grant: DesignPilotGrant): Promise<void>;
  submitMedia(scope: DesignBillingScope, actor: DesignAuthContext & { authUserId: string },
    input: DesignMediaInput, beforeRetry?: () => Promise<DesignBillingScope>): Promise<DesignMediaTask>;
}

interface Options {
  origin: string;
  internalToken: string;
  serviceToken?: string;
  fetcher?: typeof fetch;
}

const reservedMediaField = /^(?:(?:workspace|team|member|workspaceMember|user|appUser|authUser|request|project|actor)(?:id)?|idempotencyKey|role|authorization)$/i;

/** Validate the wire representation, including any transformation by toJSON. */
export function serializeMedia(input: DesignMediaInput) {
  const { operation, payload } = input;
  if (typeof operation !== 'string' || !Object.hasOwn(media, operation) ||
      !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid media request');
  }
  let body: string;
  let decoded: unknown;
  try {
    body = JSON.stringify(payload);
    decoded = JSON.parse(body);
  } catch {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid media payload');
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded) ||
      Object.keys(decoded).some(key => reservedMediaField.test(key.replaceAll('_', '')))) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid media payload');
  }
  return { operation, body, input: { operation, payload: decoded as Record<string, unknown> } };
}

const pilotId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export function isDesignPilotGrantId(value: unknown): value is string {
  return pilotId(value) && value.startsWith('od_') && value.length > 3;
}
const grantToken = (value: unknown): value is string => typeof value === 'string' && /^amr-grant-[A-Za-z0-9_-]{43}$/.test(value);

function pin({ appUserId, workspaceId, workspaceMemberId, requestId }: DesignBillingScope) {
  if (![appUserId, workspaceId, workspaceMemberId, requestId].every(validId)) {
    throw new CloudError('INVALID_ARGUMENT', 'Missing billing context');
  }
  return Object.freeze({ appUserId, workspaceId, workspaceMemberId, requestId });
}

function unavailable(retryable: boolean) {
  return new CloudError('SERVICE_UNAVAILABLE', 'AMR request outcome unavailable', {
    retryable, details: { outcome: 'unknown' },
  });
}

function forbidden(): never {
  throw new CloudError('WORKSPACE_FORBIDDEN', 'AMR billing context mismatch');
}

function expiration(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Date.parse(value) > Date.now();
}

/** Server-only. Call after Contract A approval. Never pass grants or internal headers to a browser. */
export function createDesignMetering({ origin, internalToken, serviceToken, fetcher = fetch }: Options): DesignMetering {
  const base = httpUrl(origin);
  if (base.pathname !== '/' || base.search || base.hash || !internalToken.trim()) {
    throw new Error('Invalid AMR metering configuration');
  }

  async function request(path: string, headers: Record<string, string>, body: string, expected: number,
    beforeRetry?: () => Promise<void>): Promise<Record<string, unknown>> {
    const retryMedia = expected === 202;
    const video = path === '/api/v1/media/' + media.video;
    // AMR supports a read-only receipt lookup for video. Other media replay the identical request.
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0 && beforeRetry) await beforeRetry();
      const replay = beforeRetry && attempt === 0;
      const lookup = video && attempt > 0;
      const url = new URL(path, base);
      if (lookup) url.searchParams.set('fingerprint', createHash('sha256').update(body).digest('hex'));
      let response: Response;
      try {
        response = await fetcher(url, {
          ...(lookup ? { method: 'GET' } : { method: expected === 204 ? 'DELETE' : 'POST', body }),
          redirect: 'error', cache: 'no-store',
          headers: { 'content-type': 'application/json', ...headers },
          signal: AbortSignal.timeout(retryMedia ? 30_000 : 5_000),
        });
      } catch {
        if (replay) continue;
        throw unavailable(retryMedia && !video);
      }
      const status = response.status;
      if (status === expected && status === 204) return {};
      // Local video dispatch returns 200, provider dispatch 202. Receipt reads only return 200.
      const accepted = (video && status === 200) || (!lookup && status === expected);
      if (!accepted && status !== 409) {
        await response.body?.cancel().catch(() => {});
        if (status === 401 || status === 403) forbidden();
        if (lookup) throw unavailable(false);
        if (status === 402) throw new CloudError('QUOTA_EXCEEDED', 'Funding declined', { status });
        if (status === 429) throw new CloudError('SERVICE_UNAVAILABLE', 'AMR rate limited', { status });
        if (status === 400 || status === 422) throw new CloudError('INVALID_ARGUMENT', 'AMR rejected the request');
        if (status === 404) throw new CloudError('NOT_FOUND', 'AMR resource unavailable');
        if (replay && [502, 503, 504].includes(status)) continue;
        throw unavailable(retryMedia && !video && status >= 500);
      }
      const data = await response.json().catch(() => null);
      // A stream can disconnect after headers, even after AMR has enqueued the job.
      if (video && replay && accepted && data === null) continue;
      if (status === 409) {
        if (lookup) throw new CloudError('CONFLICT', 'Video submission unresolved', {
          retryable: false, details: { outcome: 'unknown' },
        });
        const pending = retryMedia && ['request_in_progress', 'output_recovery_pending'].includes(data?.error);
        throw new CloudError('CONFLICT', 'AMR request conflict', {
          retryable: pending, ...(data?.error === 'request_state_unknown' && { details: { outcome: 'unknown' } }),
        });
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw unavailable(false);
      return data;
    }
  }

  function pilotHeaders() {
    if (!serviceToken || Buffer.byteLength(serviceToken.trim()) < 32 || serviceToken.trim() === internalToken.trim()) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Pilot credentials unavailable', { retryable: false });
    }
    return { 'x-opendesign-pilot-service-token': serviceToken };
  }
  async function revoke({ id, actor }: Pick<DesignPilotGrant, 'id' | 'actor'>) {
    if (!isDesignPilotGrantId(id) || !pilotId(actor)) forbidden();
    await request(`${grants}/${id}`, pilotHeaders(), JSON.stringify({ actor }), 204);
  }

  return {
    async issuePilotGrant(input) {
      const scope = pin(input);
      const { appUserId: actor, workspaceId: workspace } = scope;
      if (!pilotId(actor) || !pilotId(workspace)) forbidden();
      const data = await request(grants, pilotHeaders(), JSON.stringify({ actor, workspace }), 201);
      const { id, token, expires } = data;
      if (!isDesignPilotGrantId(id) || !grantToken(token) || !expiration(expires) || data.actor !== actor || data.workspace !== workspace) {
        if (isDesignPilotGrantId(id) && pilotId(data.actor)) await revoke({ id, actor: data.actor }).catch(() => {});
        throw unavailable(false);
      }
      return Object.freeze({ id, actor, workspace, token, expires, scope });
    },

    async renewPilotGrant(input, grant) {
      const scope = pin(input);
      const { id, actor, workspace, token } = grant;
      if (!isDesignPilotGrantId(id) || !pilotId(actor) || !pilotId(workspace) || !grantToken(token) ||
          actor !== scope.appUserId || workspace !== scope.workspaceId ||
          grant.scope.appUserId !== actor || grant.scope.workspaceId !== workspace ||
          grant.scope.workspaceMemberId !== scope.workspaceMemberId || grant.scope.requestId !== scope.requestId) forbidden();
      const data = await request(`${grants}/${id}/renew`, pilotHeaders(), JSON.stringify({ actor }), 200);
      if (data.id !== id || data.actor !== actor || data.workspace !== workspace || !expiration(data.expires)) {
        throw unavailable(false);
      }
      return Object.freeze({ id, actor, workspace, token, expires: data.expires, scope });
    },

    revokePilotGrant: revoke,

    async submitMedia(input, actor, requestInput, beforeRetry) {
      const scope = pin(input);
      if (actor.appUserId !== scope.appUserId || actor.workspaceId !== scope.workspaceId ||
          actor.workspaceMemberId !== scope.workspaceMemberId || actor.effectiveWriteAccess !== 'writable' ||
          !['owner', 'admin', 'member'].includes(actor.role) || !validId(actor.authUserId)) forbidden();
      if (!/^[\x20-\x7e]{1,128}$/.test(scope.requestId)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid media request ID');
      }
      const { operation, body } = serializeMedia(requestInput);
      const data = await request('/api/v1/media/' + media[operation], {
        'x-internal-token': internalToken, 'x-opendesign-user-id': actor.authUserId,
        'x-workspace-team-id': scope.workspaceId, 'x-vela-workspace-id': scope.workspaceId,
        'x-workspace-member-id': scope.workspaceMemberId, 'x-workspace-role': actor.role,
        'Idempotency-Key': scope.requestId,
      }, body, 202, beforeRetry && (async () => {
        const current = await beforeRetry();
        if (current.appUserId !== scope.appUserId || current.workspaceId !== scope.workspaceId ||
            current.workspaceMemberId !== scope.workspaceMemberId || current.requestId !== scope.requestId) forbidden();
      }));
      if (!validId(data.task_id) || !/^[A-Za-z0-9_-]{1,180}$/.test(data.task_id) || data.status !== 'queued' ||
          (data.appUserId !== undefined && data.appUserId !== scope.appUserId) ||
          (data.app_user_id !== undefined && data.app_user_id !== scope.appUserId) ||
          (data.workspace_member_id !== undefined && data.workspace_member_id !== scope.workspaceMemberId) ||
          (data.workspaceMemberId !== undefined && data.workspaceMemberId !== scope.workspaceMemberId) ||
          (data.workspaceId !== undefined && data.workspaceId !== scope.workspaceId) ||
          (data.workspace_id !== undefined && data.workspace_id !== scope.workspaceId)) throw unavailable(false);
      return Object.freeze({ taskId: data.task_id, operation, scope });
    },
  };
}
