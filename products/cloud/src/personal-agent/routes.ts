/**
 * Hono HTTP routes for the cloud-native Personal Agent (Odi) control plane.
 *
 * Enforces:
 * - 401 unauthenticated rejection (via `deps.auth` middleware)
 * - 403 viewer / missing-scope / read-only workspace write protection
 * - 404 cross-tenant isolation on owner-scoped resources
 * - Per-owner rate limiting with `security.rate_limited` audit events (429)
 * - Forced secret redaction on cloud archive exports (`forceRedactSecrets=true` by default)
 * - Request locale preservation across all state-rebuilding mutation endpoints
 */
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type {
  PersonalAgentBriefFeedback,
  PersonalAgentScheduleCadence,
  PersonalAgentScheduleKind,
  PersonalAgentScheduleStatus,
  PersonalAgentSessionAction,
} from '../../shared/personal-agent.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { timingSafeStringEqual } from '../auth/crypto.ts';
import { getAuthContext, type AuthEnv } from '../auth/middleware.ts';
import { hasMinRole, hasScope } from '../contracts/auth.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { RateLimiter } from '../infra/redis.ts';
import { rewritePersonalAgentPayloadForMergedSite } from './merged-site-urls.ts';
import type { PersonalAgentRuntime } from './runtime.ts';
import { isPersonalAgentMemoryScope } from './types.ts';
import {
  attachPatPilotCaller,
  createInMemoryRateLimiter,
  validateCompactFocus,
  validateExportQueryParams,
  validateMessageId,
  validateSearchQueryParams,
} from './security.ts';

function requireRead(c: Context<AuthEnv>) {
  const auth = getAuthContext(c);
  if (!hasScope(auth, 'projects:read')) {
    throw new CloudError('FORBIDDEN', 'Read scope is required to view Personal Agent.', { status: 403 });
  }
  return { workspaceId: auth.workspaceId, ownerId: auth.userId };
}

function requireWrite(c: Context<AuthEnv>) {
  const auth = getAuthContext(c);
  if (!hasScope(auth, 'projects:write')) {
    throw new CloudError('FORBIDDEN', 'Write scope is required to interact with Personal Agent.', { status: 403 });
  }
  if (!hasMinRole(auth, 'editor')) {
    throw new CloudError('FORBIDDEN', 'Editor role or higher is required.', { status: 403 });
  }
  if (auth.effectiveWriteAccess !== undefined && auth.effectiveWriteAccess !== 'writable') {
    throw new CloudError('FORBIDDEN', 'Workspace is currently read-only.', { status: 403 });
  }
  return {
    workspaceId: auth.workspaceId,
    ownerId: auth.userId,
    authUserId: auth.authUserId,
    appUserId: auth.appUserId,
    externalWorkspaceId: auth.externalWorkspaceId,
    workspaceType: auth.workspaceType ?? null,
    email: auth.email ?? null,
    amrWorkspaceMemberId: auth.amrWorkspaceMemberId,
    amrWorkspaceRole: auth.amrWorkspaceRole,
    amrWorkspaceLifecycleState: auth.amrWorkspaceLifecycleState,
    effectiveWriteAccess: auth.effectiveWriteAccess,
  };
}

function resolveRequestLocale(c: Context<AuthEnv>, body?: Record<string, unknown>): string | undefined {
  if (typeof body?.locale === 'string' && body.locale.trim()) {
    return body.locale.trim();
  }
  const queryLocale = c.req.query('locale')?.trim();
  if (queryLocale) return queryLocale;
  const headerLocale = c.req.header('accept-language')?.trim();
  return headerLocale || undefined;
}

async function readJsonObject(c: Context<AuthEnv>): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse((await c.req.text()) || '{}');
  } catch (err) {
    void err;
    throw new CloudError('INVALID_ARGUMENT', 'Expected a valid JSON body.', { status: 400 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON object.', { status: 400 });
  }
  return parsed as Record<string, unknown>;
}

const ALLOWED_SESSION_ACTIONS: ReadonlySet<PersonalAgentSessionAction> = new Set([
  'focus',
  'inspect',
  'send',
  'stop',
  'approve',
  'reject',
  'deploy',
]);

export type PersonalAgentRoutesDeps = {
  runtime: PersonalAgentRuntime;
  auth: MiddlewareHandler<AuthEnv>;
  rateLimiter?: Pick<RateLimiter, 'consume'>;
  /** Defaults to `true` in cloud mode so export requests cannot disable secret redaction. */
  forceRedactSecrets?: boolean;
  /** Optional internal maintenance token for `POST /archive/purge`. Falls back to `OPENDESIGN_INTERNAL_API_TOKEN`. */
  internalMaintenanceToken?: string;
  /**
   * Whether PAT callers are permitted to invoke Pilot-dispatching Personal Agent routes
   * (requires `PAT_AUTH_ENABLED` and `mcp:tools` scope, matching `api.ts`).
   * Defaults to `runtimeEnv.source.PAT_AUTH_ENABLED === 'true'`.
   */
  patAuthEnabled?: boolean;
  /** Optional synthetic traffic classifier so patrol traffic is excluded from business metrics. */
  isSynthetic?: (c: Context<AuthEnv>) => boolean;
  /** Canonical application origin (APP_PUBLIC_ORIGIN) used to rewrite absolute links for merged-site requests. */
  appOrigin?: string;
};

export function createPersonalAgentRoutes(deps: PersonalAgentRoutesDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const limiter = deps.rateLimiter ?? createInMemoryRateLimiter();
  const forceRedactSecrets = deps.forceRedactSecrets ?? true;
  const patAuthEnabled = deps.patAuthEnabled ?? (runtimeEnv.source.PAT_AUTH_ENABLED?.trim().toLowerCase() === 'true');
  const appOrigin = deps.appOrigin?.trim() || undefined;

  function rewriteForRequest<T>(c: Context<AuthEnv>, payload: T): T {
    return rewritePersonalAgentPayloadForMergedSite(payload, c.get('mergedSiteBase'), appOrigin);
  }

  function requirePilotWrite(c: Context<AuthEnv>) {
    const owner = requireWrite(c);
    const auth = getAuthContext(c);
    if (auth.authMethod === 'pat') {
      if (!patAuthEnabled) {
        throw new CloudError('FORBIDDEN', 'PAT access to Personal Agent Pilot execution is disabled.', { status: 403 });
      }
      if (!auth.tokenId?.trim()) {
        throw new CloudError('FORBIDDEN', 'PAT token identity is required for Pilot execution.', { status: 403 });
      }
      if (!hasScope(auth, 'mcp:tools')) {
        throw new CloudError('FORBIDDEN', "Missing required scope 'mcp:tools' for PAT Pilot execution.", {
          status: 403,
          details: { requiredScope: 'mcp:tools' },
        });
      }
      attachPatPilotCaller(owner, { tokenId: auth.tokenId.trim() });
    }
    return owner;
  }

  async function enforceRateLimit(
    owner: { workspaceId: string; ownerId: string },
    bucket: string,
    limit: number,
    windowSec: number,
  ): Promise<void> {
    const res = await limiter.consume(`pa-${bucket}:${owner.workspaceId}:${owner.ownerId}`, limit, windowSec * 1000);
    if (!res.allowed) {
      await deps.runtime.recordAuditEvent(owner, {
        action: 'security.rate_limited',
        actorSource: 'web',
        outcome: 'blocked',
        detail: { bucket, limit, windowSec, retryAfterSec: res.retryAfterSec },
      });
      throw new CloudError('RATE_LIMITED', 'Too many requests. Try again in a moment.', { status: 429 });
    }
  }

  app.onError((err, c) => {
    if (isCloudError(err)) {
      return c.json(err.toJSON(), err.status as ContentfulStatusCode);
    }
    console.error('[personal-agent] Unhandled route error:', err);
    return c.json({ error: { code: 'INTERNAL', message: 'Unexpected server error' } }, 500);
  });

  app.use('*', bodyLimit({ maxSize: 256 * 1024 }));

  // Internal maintenance trigger (authenticated solely by internal service token, never user sessions).
  app.post('/archive/purge', async (c) => {
    const expectedToken =
      deps.internalMaintenanceToken?.trim()
      || runtimeEnv.source.OPENDESIGN_INTERNAL_API_TOKEN?.trim()
      || '';
    if (!expectedToken) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Internal maintenance token is not configured.', { status: 503 });
    }
    const authHeader = c.req.header('authorization') ?? '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken = c.req.header('x-internal-token')?.trim() ?? '';
    const candidate = headerToken || bearer;
    if (!candidate || !timingSafeStringEqual(candidate, expectedToken)) {
      throw new CloudError('UNAUTHORIZED', 'Invalid internal maintenance token.', { status: 401 });
    }
    const body = await readJsonObject(c);
    let retentionDays: number | undefined;
    if (body.retentionDays !== undefined) {
      if (
        typeof body.retentionDays !== 'number'
        || !Number.isFinite(body.retentionDays)
        || body.retentionDays < 1
        || body.retentionDays > 3650
      ) {
        throw new CloudError('INVALID_ARGUMENT', 'retentionDays must be a number between 1 and 3650.', { status: 400 });
      }
      retentionDays = Math.floor(body.retentionDays);
    }
    c.header('Cache-Control', 'no-store');
    const result = await deps.runtime.purgeAllExpiredArchives({
      retentionDays,
      actorSource: 'system',
    });
    return c.json(result, 200);
  });

  app.use('*', deps.auth);

  app.get('/', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, await deps.runtime.getState(owner, { locale: resolveRequestLocale(c) })));
  });

  app.patch('/profile', async (c) => {
    const owner = requireWrite(c);
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const name = typeof body.name === 'string' ? body.name : undefined;
    const activeWorkerChatId = body.activeWorkerChatId === null
      ? null
      : typeof body.activeWorkerChatId === 'string'
        ? body.activeWorkerChatId
        : undefined;
    const paused = typeof body.paused === 'boolean' ? body.paused : undefined;
    const persona = typeof body.persona === 'string' ? body.persona.slice(0, 2000) : undefined;
    const proactivePushEnabled = typeof body.proactivePushEnabled === 'boolean'
      ? body.proactivePushEnabled
      : undefined;
    return c.json(rewriteForRequest(c, await deps.runtime.updateProfile(owner, {
      name,
      activeWorkerChatId,
      paused,
      persona,
      proactivePushEnabled,
    }, { locale })));
  });

  app.get('/activities', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, { activities: await deps.runtime.listActivities(owner) }));
  });

  app.get('/schedules', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, { schedules: await deps.runtime.listSchedules(owner) }));
  });

  app.post('/schedules', async (c) => {
    const owner = requireWrite(c);
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const cadenceValues = new Set<PersonalAgentScheduleCadence>(['once', 'hourly', 'daily', 'weekly']);
    const kindValues = new Set<PersonalAgentScheduleKind>(['briefing', 'creative_task', 'check_in', 'reminder']);
    const cadence = typeof body.cadence === 'string' && cadenceValues.has(body.cadence as PersonalAgentScheduleCadence)
      ? body.cadence as PersonalAgentScheduleCadence
      : undefined;
    const kind = typeof body.kind === 'string' && kindValues.has(body.kind as PersonalAgentScheduleKind)
      ? body.kind as PersonalAgentScheduleKind
      : undefined;
    const state = await deps.runtime.createSchedule(owner, {
      presetId: typeof body.presetId === 'string' ? body.presetId : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
      kind,
      cadence,
      scheduleLabel: typeof body.scheduleLabel === 'string' ? body.scheduleLabel : undefined,
    }, { locale });
    return c.json(rewriteForRequest(c, state), 201);
  });

  app.patch('/schedules/:id', async (c) => {
    const owner = requireWrite(c);
    const id = c.req.param('id');
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const statusValues = new Set<PersonalAgentScheduleStatus>(['active', 'paused', 'completed']);
    const cadenceValues = new Set<PersonalAgentScheduleCadence>(['once', 'hourly', 'daily', 'weekly']);
    const status = typeof body.status === 'string' && statusValues.has(body.status as PersonalAgentScheduleStatus)
      ? body.status as PersonalAgentScheduleStatus
      : undefined;
    const cadence = typeof body.cadence === 'string' && cadenceValues.has(body.cadence as PersonalAgentScheduleCadence)
      ? body.cadence as PersonalAgentScheduleCadence
      : undefined;
    const state = await deps.runtime.updateSchedule(owner, id, {
      title: typeof body.title === 'string' ? body.title : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
      scheduleLabel: typeof body.scheduleLabel === 'string' ? body.scheduleLabel : undefined,
      status,
      cadence,
    }, { locale });
    return c.json(rewriteForRequest(c, state));
  });

  app.post('/schedules/:id/run', async (c) => {
    const owner = requirePilotWrite(c);
    const id = c.req.param('id');
    return c.json(rewriteForRequest(c, await deps.runtime.runScheduleNow(owner, id, { locale: resolveRequestLocale(c) })));
  });

  app.delete('/schedules/:id', async (c) => {
    const owner = requireWrite(c);
    const id = c.req.param('id');
    return c.json(rewriteForRequest(c, await deps.runtime.deleteSchedule(owner, id, { locale: resolveRequestLocale(c) })));
  });

  app.post('/briefs/:id/feedback', async (c) => {
    const owner = requireWrite(c);
    const id = c.req.param('id');
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const feedback = body.feedback === 'up' || body.feedback === 'down' || body.feedback === 'dismiss'
      ? body.feedback as PersonalAgentBriefFeedback
      : undefined;
    if (!feedback) {
      throw new CloudError('INVALID_ARGUMENT', 'feedback must be up, down, or dismiss.', { status: 400 });
    }
    return c.json(rewriteForRequest(c, await deps.runtime.recordBriefFeedback(owner, id, feedback, { locale })));
  });

  app.post('/turns', async (c) => {
    const owner = requirePilotWrite(c);
    await enforceRateLimit(owner, 'turn', 60, 60);
    const body = await readJsonObject(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) {
      throw new CloudError('INVALID_ARGUMENT', 'Message text is required.', { status: 400 });
    }
    const policy = body.paidGenerationPolicy === 'auto' || body.paidGenerationPolicy === 'ask' || body.paidGenerationPolicy === 'forbid'
      ? body.paidGenerationPolicy
      : undefined;
    const locale = resolveRequestLocale(c, body);
    const requestId = c.req.header('x-request-id')?.trim() || undefined;
    const result = await deps.runtime.handleTurn(owner, {
      text: text.slice(0, 8000),
      activeWorkerChatId: body.activeWorkerChatId === null
        ? null
        : typeof body.activeWorkerChatId === 'string'
          ? body.activeWorkerChatId
          : undefined,
      replyToMessageId: typeof body.replyToMessageId === 'string' && body.replyToMessageId.trim()
        ? body.replyToMessageId.trim()
        : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
      paidGenerationPolicy: policy,
      locale,
    }, { kind: 'web' }, {
      requestId,
      ...(deps.isSynthetic?.(c) ? { isSynthetic: true } : {}),
    });
    return c.json(rewriteForRequest(c, {
      userMessage: result.userMessage,
      assistantMessage: result.assistantMessage,
      state: result.state,
    }));
  });

  app.get('/sessions', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, { sessions: await deps.runtime.listSessions(owner) }));
  });

  app.get('/sessions/:chatId', async (c) => {
    const owner = requireRead(c);
    const chatId = c.req.param('chatId');
    const detail = await deps.runtime.inspectSession(owner, chatId);
    if (!detail) {
      throw new CloudError('NOT_FOUND', 'Session not found.', { status: 404 });
    }
    return c.json(rewriteForRequest(c, { session: detail }));
  });

  app.post('/sessions/:chatId/action', async (c) => {
    const owner = requirePilotWrite(c);
    const chatId = c.req.param('chatId');
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const action = typeof body.action === 'string' ? body.action as PersonalAgentSessionAction : undefined;
    if (!action || !ALLOWED_SESSION_ACTIONS.has(action)) {
      throw new CloudError('INVALID_ARGUMENT', 'Unsupported session action.', { status: 400 });
    }
    const state = await deps.runtime.runSessionAction(owner, chatId, {
      action,
      text: typeof body.text === 'string' ? body.text : undefined,
      approvalId: typeof body.approvalId === 'string' ? body.approvalId : undefined,
    }, { locale });
    return c.json(rewriteForRequest(c, state));
  });

  app.get('/memories', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, await deps.runtime.listMemories(owner)));
  });

  app.put('/memories', async (c) => {
    const owner = requireWrite(c);
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    if (!isPersonalAgentMemoryScope(body.scope)) {
      throw new CloudError('INVALID_ARGUMENT', 'scope must be user_profile or working_memory.', { status: 400 });
    }
    const key = typeof body.key === 'string' ? body.key : '';
    const content = typeof body.content === 'string' ? body.content : '';
    return c.json(rewriteForRequest(c, await deps.runtime.upsertMemory(owner, { scope: body.scope, key, content }, { locale })));
  });

  app.delete('/memories/:id', async (c) => {
    const owner = requireWrite(c);
    const id = c.req.param('id');
    return c.json(rewriteForRequest(c, await deps.runtime.deleteMemory(owner, id, { locale: resolveRequestLocale(c) })));
  });

  app.get('/messages', async (c) => {
    const owner = requireRead(c);
    const rawBefore = c.req.query('before')?.trim();
    const rawAfter = c.req.query('after')?.trim();
    const beforeId = rawBefore ? validateMessageId(rawBefore) : undefined;
    const afterId = rawAfter ? validateMessageId(rawAfter) : undefined;
    const rawLimit = Number(c.req.query('limit') ?? '40');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 40;
    return c.json(rewriteForRequest(c, await deps.runtime.listMessagesPage(owner, { beforeId, afterId, limit })));
  });

  app.get('/messages/search', async (c) => {
    const owner = requireRead(c);
    await enforceRateLimit(owner, 'search', 40, 60);
    const params = validateSearchQueryParams({
      q: c.req.query('q'),
      role: c.req.query('role'),
      platform: c.req.query('platform'),
      workerChatId: c.req.query('workerChatId'),
      hasArtifacts: c.req.query('hasArtifacts'),
      since: c.req.query('since'),
      until: c.req.query('until'),
      limit: c.req.query('limit'),
    });
    const hits = await deps.runtime.searchMessages(owner, params);
    await deps.runtime.recordAuditEvent(owner, {
      action: 'archive.search',
      actorSource: 'web',
      outcome: 'allowed',
      detail: {
        query: params.query.slice(0, 80),
        hitCount: hits.length,
        ...(params.platform ? { platform: params.platform } : {}),
      },
    });
    return c.json(rewriteForRequest(c, { query: params.query, hits }));
  });

  app.get('/messages/export', async (c) => {
    const owner = requireRead(c);
    await enforceRateLimit(owner, 'export', 5, 300);
    const params = validateExportQueryParams({
      format: c.req.query('format'),
      since: c.req.query('since'),
      until: c.req.query('until'),
      platform: c.req.query('platform'),
      after: c.req.query('after'),
      limit: c.req.query('limit'),
      redactSecrets: c.req.query('redactSecrets'),
    });
    const result = rewriteForRequest(c, await deps.runtime.exportMessages(owner, {
      since: params.since,
      until: params.until,
      platform: params.platform,
      afterId: params.afterId,
      limit: params.limit,
      redactSecrets: forceRedactSecrets ? true : params.redactSecrets,
      actorSource: 'web',
    }));
    if (params.format === 'jsonl') {
      const body = result.messages.map((m) => JSON.stringify(m)).join('\n');
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Disposition': 'attachment; filename="odi-archive.jsonl"',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return c.json(result);
  });

  app.get('/messages/around/:messageId', async (c) => {
    const owner = requireRead(c);
    const messageId = validateMessageId(c.req.param('messageId'));
    const rawRadius = Number(c.req.query('radius') ?? '6');
    const radius = Number.isFinite(rawRadius) ? Math.max(1, Math.min(20, Math.floor(rawRadius))) : 6;
    return c.json(rewriteForRequest(c, await deps.runtime.listMessagesAround(owner, messageId, radius)));
  });

  app.delete('/messages/:messageId', async (c) => {
    const owner = requireWrite(c);
    await enforceRateLimit(owner, 'delete', 30, 60);
    const messageId = validateMessageId(c.req.param('messageId'));
    return c.json(rewriteForRequest(c, await deps.runtime.deleteMessage(owner, messageId, 'web', { locale: resolveRequestLocale(c) })));
  });

  app.get('/compactions', async (c) => {
    const owner = requireRead(c);
    return c.json(rewriteForRequest(c, await deps.runtime.listCompactions(owner)));
  });

  app.post('/compact', async (c) => {
    const owner = requireWrite(c);
    await enforceRateLimit(owner, 'compact', 10, 60);
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const focus = validateCompactFocus(body.focus);
    const keepRecent = typeof body.keepRecent === 'number' && Number.isFinite(body.keepRecent)
      ? Math.max(0, Math.floor(body.keepRecent))
      : undefined;
    return c.json(rewriteForRequest(c, await deps.runtime.compactNow(owner, { trigger: 'manual', focus, keepRecent, locale })));
  });

  app.get('/audit', async (c) => {
    const owner = requireRead(c);
    const rawLimit = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50;
    return c.json({ events: await deps.runtime.listAuditLogs(owner, limit) });
  });

  app.post('/messages/:messageId/reactions', async (c) => {
    const owner = requireWrite(c);
    const messageId = c.req.param('messageId');
    const body = await readJsonObject(c);
    const locale = resolveRequestLocale(c, body);
    const emoji = typeof body.emoji === 'string' ? body.emoji.trim() : '';
    if (!emoji) {
      throw new CloudError('INVALID_ARGUMENT', 'emoji is required.', { status: 400 });
    }
    return c.json(rewriteForRequest(c, await deps.runtime.toggleMessageReaction(owner, messageId, emoji, { locale })));
  });

  return app;
}
