import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { isUuid } from '../../shared/project-validation.ts';
import {
  CHANNEL_PLATFORMS,
  type ChannelCreateInput,
  type ChannelPlatform,
  type ChannelSimulateInput,
  type ChannelUpdateInput,
  type FeishuRegistrationBeginInput,
} from '../../shared/channels.ts';
import { loadPrismChannelSetupGuide } from '../../shared/prism-channel-guides.ts';
import { hasMinRole, hasScope } from '../contracts/auth.ts';
import { getAuthContext, type AuthEnv } from '../auth/middleware.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { ChannelService } from './service.ts';

function requireChannelWrite(c: Context<AuthEnv>) {
  const auth = getAuthContext(c);
  if (!hasScope(auth, 'projects:write')) {
    throw new CloudError('FORBIDDEN', 'Write scope is required to manage channels.', { status: 403 });
  }
  if (!hasMinRole(auth, 'editor')) {
    throw new CloudError('FORBIDDEN', 'Editor role or higher is required to manage channels.', { status: 403 });
  }
  if (auth.effectiveWriteAccess !== undefined && auth.effectiveWriteAccess !== 'writable') {
    throw new CloudError('FORBIDDEN', 'Workspace is currently read-only.', { status: 403 });
  }
  return { workspaceId: auth.workspaceId, ownerId: auth.userId };
}

function requireChannelRead(c: Context<AuthEnv>) {
  const auth = getAuthContext(c);
  if (!hasScope(auth, 'projects:read')) {
    throw new CloudError('FORBIDDEN', 'Read scope is required to view channels.', { status: 403 });
  }
  return { workspaceId: auth.workspaceId, ownerId: auth.userId };
}

function assertUuidParam(id: string, label = 'channelId'): string {
  if (!isUuid(id)) {
    throw new CloudError('INVALID_ARGUMENT', `${label} must be a valid UUID.`, { status: 400 });
  }
  return id;
}

async function readJsonObject(c: Context<AuthEnv>): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse((await c.req.text()) || '{}');
  } catch {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a valid JSON body.', { status: 400 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON object.', { status: 400 });
  }
  return parsed as Record<string, unknown>;
}

export type ChannelRoutesDeps = {
  service?: ChannelService;
  auth: MiddlewareHandler<AuthEnv>;
};

export function createChannelRoutes(deps: ChannelRoutesDeps): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.onError((err, c) => {
    if (isCloudError(err)) {
      return c.json(err.toJSON(), err.status as ContentfulStatusCode);
    }
    console.error('[channels] Unhandled route error:', err);
    return c.json(
      { code: 'INTERNAL_ERROR', error: 'Channel request failed.' },
      500,
    );
  });

  // Setup guide reads work even before credential encryption (deps.service) is configured.
  app.get('/setup-guide', deps.auth, async (c) => {
    requireChannelRead(c);
    const platformParam = (c.req.query('platform') ?? 'feishu').trim().toLowerCase();
    if (!(CHANNEL_PLATFORMS as readonly string[]).includes(platformParam)) {
      throw new CloudError('INVALID_ARGUMENT', 'platform must be one of feishu, discord, or slack.', { status: 400 });
    }
    const locale = (c.req.query('locale') ?? 'en-US').trim() || 'en-US';
    c.header('Cache-Control', 'private, max-age=300');
    return c.json(await loadPrismChannelSetupGuide({
      platform: platformParam as ChannelPlatform,
      locale,
    }));
  });

  // Authenticated management API
  const authed = new Hono<AuthEnv>();
  authed.use('*', deps.auth, async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!deps.service) {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Channels are not available on this server.', { status: 503 });
    }
    await next();
  });

  function canSeeCodes(c: Context<AuthEnv>) {
    const auth = getAuthContext(c);
    return hasScope(auth, 'projects:write') && hasMinRole(auth, 'editor')
      && (auth.effectiveWriteAccess === undefined || auth.effectiveWriteAccess === 'writable');
  }

  authed.get('/', async (c) => {
    const owner = requireChannelRead(c);
    const result = await deps.service!.list(owner);
    if (!canSeeCodes(c)) for (const channel of result.channels) delete channel.ownerClaimCode;
    return c.json(result);
  });

  authed.post('/', async (c) => {
    const owner = requireChannelWrite(c);
    const body = (await readJsonObject(c)) as unknown as ChannelCreateInput;
    const created = await deps.service!.create(owner, body);
    return c.json(created, 201);
  });

  authed.post('/test', async (c) => {
    const owner = requireChannelWrite(c);
    const body = (await readJsonObject(c)) as unknown as ChannelCreateInput;
    return c.json(await deps.service!.testDraft(owner, body));
  });

  authed.post('/feishu/registration/begin', async (c) => {
    const owner = requireChannelWrite(c);
    const body = (await readJsonObject(c)) as unknown as FeishuRegistrationBeginInput;
    return c.json(await deps.service!.beginFeishuRegistration(owner, body), 201);
  });

  authed.post('/feishu/registration/:registrationId/poll', async (c) => {
    const owner = requireChannelWrite(c);
    const registrationId = assertUuidParam(c.req.param('registrationId'), 'registrationId');
    return c.json(await deps.service!.pollFeishuRegistration(owner, registrationId));
  });


  authed.get('/:id', async (c) => {
    const owner = requireChannelRead(c);
    const result = await deps.service!.get(owner, assertUuidParam(c.req.param('id')));
    if (!canSeeCodes(c)) delete result.channel.ownerClaimCode;
    return c.json(result);
  });

  authed.patch('/:id', async (c) => {
    const owner = requireChannelWrite(c);
    const body = (await readJsonObject(c)) as unknown as ChannelUpdateInput;
    return c.json(await deps.service!.update(owner, assertUuidParam(c.req.param('id')), body));
  });

  authed.delete('/:id', async (c) => {
    const owner = requireChannelWrite(c);
    return c.json(await deps.service!.remove(owner, assertUuidParam(c.req.param('id'))));
  });

  authed.post('/:id/test', async (c) => {
    const owner = requireChannelWrite(c);
    return c.json(await deps.service!.testSaved(owner, assertUuidParam(c.req.param('id'))));
  });

  authed.post('/:id/owner-claim', async (c) => {
    const owner = requireChannelWrite(c);
    return c.json(await deps.service!.issueOwnerClaim(owner, assertUuidParam(c.req.param('id')), await readJsonObject(c)));
  });

  authed.post('/:id/reconnect', async (c) => {
    const owner = requireChannelWrite(c);
    return c.json(await deps.service!.reconnect(owner, assertUuidParam(c.req.param('id'))));
  });

  authed.post('/:id/simulate', async (c) => {
    const owner = requireChannelWrite(c);
    const body = (await readJsonObject(c)) as unknown as ChannelSimulateInput;
    return c.json(await deps.service!.simulateMessage(owner, assertUuidParam(c.req.param('id')), body));
  });

  authed.get('/:id/sessions', async (c) => {
    const owner = requireChannelRead(c);
    return c.json(await deps.service!.listSessions(owner, assertUuidParam(c.req.param('id'))));
  });

  authed.get('/:id/messages', async (c) => {
    const owner = requireChannelRead(c);
    return c.json(await deps.service!.listMessages(owner, assertUuidParam(c.req.param('id'))));
  });

  authed.get('/:id/pairings', async (c) => {
    const owner = requireChannelRead(c);
    const result = await deps.service!.listPairings(owner, assertUuidParam(c.req.param('id')));
    if (!canSeeCodes(c)) result.pairings = result.pairings.filter(pairing => Boolean(pairing.externalSenderId));
    return c.json(result);
  });

  authed.post('/:id/pairings/invite', async (c) => {
    const owner = requireChannelWrite(c);
    const body = await readJsonObject(c);
    return c.json(
      await deps.service!.createCollaboratorInvite(
        owner,
        assertUuidParam(c.req.param('id')),
        typeof body.note === 'string' ? body.note : undefined,
      ),
      201,
    );
  });

  authed.post('/:id/pairings/:pairingId/decide', async (c) => {
    const owner = requireChannelWrite(c);
    const id = assertUuidParam(c.req.param('id'));
    const pairingId = assertUuidParam(c.req.param('pairingId'), 'pairingId');
    const body = await readJsonObject(c);
    const approved = body.approved === true;
    return c.json(await deps.service!.decidePairing(owner, id, pairingId, approved));
  });

  app.route('/', authed);
  return app;
}
