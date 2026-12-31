import assert from 'node:assert/strict';
import { test } from 'node:test';
import { format } from 'node:url';
import { Hono } from 'hono';
import {
  buildDiscordBotInviteUrl,
  buildSlackPrefilledAppUrl,
  normalizeChannelConfig,
  type ChannelPairingRecord,
  type ChannelSessionRecord,
} from '../../shared/channels.ts';
import { classifyChannelError } from '../../shared/channel-error-catalog/classifier.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import {
  computeDiscordGatewayIntents,
  DISCORD_BASE_INTENTS,
  DISCORD_MESSAGE_CONTENT_INTENT,
  discordAdapter,
} from '../../src/channels/adapters/discord.ts';
import {
  createRedisFeishuRegistrationStore,
  FEISHU_REGISTRATION_ENDPOINTS,
} from '../../src/channels/feishu-registration.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createChannelRoutes } from '../../src/channels/routes.ts';
import { createChannelService } from '../../src/channels/service.ts';
import { createLocalChannelCoordinator, type ChannelRedisLike } from '../../src/channels/stores/redis-coord.ts';
import type {
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
} from '../../src/channels/types.ts';

function makeMemoryStore(initial: DecryptedChannel[] = []): ChannelStorePort & {
  channels: Map<string, DecryptedChannel>;
  pairings: Map<string, ChannelPairingRecord>;
} {
  const channels = new Map<string, DecryptedChannel>(initial.map((c) => [c.id, c]));
  const sessions = new Map<string, ChannelSessionRecord>();
  const pairings = new Map<string, ChannelPairingRecord>();
  let pairingSeq = 0;

  return {
    channels,
    pairings,
    listByOwner: async (owner) =>
      [...channels.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const c = channels.get(id);
      return c && c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId ? c : null;
    },
    getByIdPublic: async (id) => channels.get(id) ?? null,
    listEnabledPersistent: async () => [...channels.values()].filter((c) => c.enabled),
    create: async (input) => {
      const now = new Date().toISOString();
      const created: DecryptedChannel = {
        ...input,
        credentialsKeyVersion: 1,
        credentialsEncrypted: 'enc',
        status: 'disconnected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: now,
        updatedAt: now,
      };
      channels.set(created.id, created);
      return created;
    },
    update: async (owner, id, patch) => {
      const prev = channels.get(id);
      if (!prev || prev.workspaceId !== owner.workspaceId || prev.ownerId !== owner.ownerId) return null;
      const next: DecryptedChannel = {
        ...prev,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.transport !== undefined ? { transport: patch.transport } : {}),
        ...(patch.config !== undefined ? { config: patch.config } : {}),
        ...(patch.credentials !== undefined ? { credentials: patch.credentials } : {}),
        ...(patch.botIdentity !== undefined ? { botIdentity: patch.botIdentity } : {}),
        updatedAt: new Date().toISOString(),
      };
      channels.set(id, next);
      return next;
    },
    updateRuntimeState: async (id, patch) => {
      const prev = channels.get(id);
      if (!prev) return;
      channels.set(id, {
        ...prev,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
        ...(patch.lastConnectedAt !== undefined ? { lastConnectedAt: patch.lastConnectedAt } : {}),
        ...(patch.lastEventAt !== undefined ? { lastEventAt: patch.lastEventAt } : {}),
        ...(patch.botIdentity !== undefined ? { botIdentity: patch.botIdentity } : {}),
      });
    },
    delete: async (owner, id) => {
      const prev = channels.get(id);
      if (!prev || prev.workspaceId !== owner.workspaceId || prev.ownerId !== owner.ownerId) return false;
      return channels.delete(id);
    },
    getSession: async (channelId, threadKey) => sessions.get(`${channelId}:${threadKey}`) ?? null,
    upsertSession: async (input) => {
      const now = new Date().toISOString();
      const rec: ChannelSessionRecord = {
        channelId: input.channelId,
        externalThreadKey: input.externalThreadKey,
        externalChatId: input.externalChatId,
        externalSenderId: input.externalSenderId,
        externalSenderName: input.externalSenderName ?? null,
        superAgentChatId: input.superAgentChatId,
        contextMeta: input.contextMeta ?? null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      sessions.set(`${input.channelId}:${input.externalThreadKey}`, rec);
      return rec;
    },
    deleteSession: async (channelId, threadKey) => {
      sessions.delete(`${channelId}:${threadKey}`);
    },
    listSessions: async (channelId) => [...sessions.values()].filter((s) => s.channelId === channelId),
    listPairings: async (channelId) =>
      [...pairings.values()].filter((p) => p.channelId === channelId).reverse(),
    findPendingPairingBySender: async (channelId, senderId) =>
      [...pairings.values()].find(
        (p) => p.channelId === channelId && p.externalSenderId === senderId && p.status === 'pending',
      ) ?? null,
    findPairingByCode: async (channelId, code) =>
      [...pairings.values()].find(
        (p) => p.channelId === channelId && p.code === code.trim().toUpperCase(),
      ) ?? null,
    findPairingById: async (channelId, pairingId) => {
      const p = pairings.get(pairingId);
      return p && p.channelId === channelId ? p : null;
    },
    createPairing: async (input) => {
      pairingSeq += 1;
      const now = new Date().toISOString();
      const rec: ChannelPairingRecord = {
        id: `00000000-0000-4000-8000-${String(pairingSeq).padStart(12, '0')}`,
        channelId: input.channelId,
        kind: input.kind,
        code: input.code.trim().toUpperCase(),
        externalSenderId: input.externalSenderId ?? null,
        externalSenderName: input.externalSenderName ?? null,
        role: input.role ?? 'collaborator',
        status: 'pending',
        expiresAt: input.expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      pairings.set(rec.id, rec);
      return rec;
    },
    updatePairingStatus: async (channelId, pairingId, status) => {
      const prev = pairings.get(pairingId);
      if (!prev || prev.channelId !== channelId) return null;
      const next: ChannelPairingRecord = { ...prev, status, updatedAt: new Date().toISOString() };
      pairings.set(pairingId, next);
      return next;
    },
    claimPairing: async (channelId, pairingId) => {
      const prev = pairings.get(pairingId);
      if (!prev || prev.channelId !== channelId || prev.status !== 'pending') return null;
      if (Date.parse(prev.expiresAt) <= Date.now()) return null;
      const next: ChannelPairingRecord = { ...prev, status: 'used', updatedAt: new Date().toISOString() };
      pairings.set(pairingId, next);
      return next;
    },
    recordMessage: async (input) => ({
      id: 'msg-1',
      channelId: input.channelId,
      externalEventId: input.externalEventId ?? null,
      direction: input.direction,
      externalChatId: input.externalChatId,
      externalSenderId: input.externalSenderId ?? null,
      superAgentChatId: input.superAgentChatId ?? null,
      summary: input.summary,
      status: input.status,
      error: input.error ?? null,
      createdAt: new Date().toISOString(),
    }),
    listMessages: async () => [],
  };
}

function makeFakeRedis(): ChannelRedisLike {
  const map = new Map<string, { value: string; expiresAt: number }>();
  return {
    set: async (key, value, expiryMode, time, setMode?: 'NX') => {
      const now = Date.now();
      const existing = map.get(key);
      if (existing && existing.expiresAt <= now) map.delete(key);
      if (setMode === 'NX' && map.has(key)) return null;
      const ttlMs = expiryMode === 'EX' ? time * 1000 : time;
      map.set(key, { value, expiresAt: now + ttlMs });
      return 'OK';
    },
    get: async (key) => {
      const entry = map.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        map.delete(key);
        return null;
      }
      return entry.value;
    },
    del: async (key) => (map.delete(key) ? 1 : 0),
    eval: async (_script, _numkeys, key, token) => {
      const entry = map.get(String(key));
      if (entry && entry.value === String(token)) {
        map.delete(String(key));
        return 1;
      }
      return 0;
    },
  };
}

function makeStubRunner(onRun?: (text: string) => void): ChannelSuperAgentRunner {
  return {
    runTurn: async (_owner, input) => {
      onRun?.(input.text);
      return { chatId: 'sa-1', state: 'idle', assistantText: `Ran: ${input.text}`, artifacts: [], approvals: [] };
    },
    stopTurn: async () => {},
    answerApproval: async (_o, chatId) => ({ chatId, state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
    getChat: async () => null,
  };
}

test('Feishu/Lark 1-click registration enforces hardcoded hosts, hides device_code & client_secret, auto-binds owner & domain, and is idempotent across replicas', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const syncEvents: Array<{ channelId: string; action: string }> = [];
  await coordinator.subscribeSync((msg) => syncEvents.push({ channelId: msg.channelId, action: msg.action }));

  const fakeRedis = makeFakeRedis();
  const regStorePodA = createRedisFeishuRegistrationStore(fakeRedis);
  const regStorePodB = createRedisFeishuRegistrationStore(fakeRedis);

  const outboundCalls: Array<{ url: string; body: string; redirect?: RequestRedirect }> = [];
  let pollStep = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    outboundCalls.push({ url, body, redirect: init?.redirect });

    if (url === FEISHU_REGISTRATION_ENDPOINTS.feishu || url === FEISHU_REGISTRATION_ENDPOINTS.lark) {
      const params = new URLSearchParams(body);
      const action = params.get('action');
      if (action === 'begin') {
        assert.equal(params.get('archetype'), 'PersonalAgent');
        assert.equal(params.get('auth_method'), 'client_secret');
        assert.equal(params.get('request_user_info'), 'open_id');
        assert.equal(init?.redirect, 'error');
        return Response.json({
          device_code: 'server-only-device-code-secret',
          user_code: 'ABCD-1234',
          verification_uri_complete: format({
            protocol: 'https:',
            hostname: 'open.feishu.cn',
            pathname: '/page/launcher',
            query: { user_code: 'ABCD-1234' },
          }),
          expires_in: 600,
          interval: 5,
        });
      }
      if (action === 'poll') {
        assert.equal(params.get('device_code'), 'server-only-device-code-secret');
        assert.equal(init?.redirect, 'error');
        pollStep += 1;
        if (pollStep === 1) {
          return Response.json({ error: 'authorization_pending', code: 20094 }, { status: 400 });
        }
        if (pollStep === 2) {
          return Response.json({ error: 'slow_down', code: 20095 }, { status: 400 });
        }
        return Response.json({
          client_id: 'cli_quick_reg_001',
          client_secret: 'super-secret-never-sent-to-browser-9999',
          user_info: {
            open_id: 'ou_auto_owner_42',
            tenant_brand: 'lark',
          },
        });
      }
    }
    if (url.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
      return Response.json({ code: 0, tenant_access_token: 'tok-1', expire: 7200 });
    }
    if (url.includes('/open-apis/bot/v3/info')) {
      return Response.json({ code: 0, bot: { open_id: 'ou_bot_1', app_name: 'Odi Personal Bot' } });
    }
    return Response.json({ error: 'unexpected url' }, { status: 404 });
  };

  const router = createChannelRouter({
    store,
    coordinator,
    runner: makeStubRunner(),
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
  });

  const servicePodA = createChannelService({
    store,
    coordinator,
    router,
    feishuRegistrationStore: regStorePodA,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
    cloudMode: true,
  });
  const servicePodB = createChannelService({
    store,
    coordinator,
    router,
    feishuRegistrationStore: regStorePodB,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
    cloudMode: true,
  });

  const ownerA = { workspaceId: 'ws-a', ownerId: 'user-a' };
  const ownerB = { workspaceId: 'ws-b', ownerId: 'user-b' };

  // 1. Begin on Pod A -> never leaks device_code
  const begun = await servicePodA.beginFeishuRegistration(ownerA, { domain: 'feishu' });
  assert.ok(begun.registrationId);
  assert.equal(begun.domain, 'feishu');
  assert.equal(
    begun.verificationUrl,
    format({
      protocol: 'https:',
      hostname: 'open.feishu.cn',
      pathname: '/page/launcher',
      query: { user_code: 'ABCD-1234' },
    }),
  );
  assert.equal(begun.userCode, 'ABCD-1234');
  assert.equal(JSON.stringify(begun).includes('server-only-device-code-secret'), false);

  // 2. Cross-owner poll is rejected with 404
  await assert.rejects(
    () => servicePodB.pollFeishuRegistration(ownerB, begun.registrationId),
    (err: unknown) => (err as { status?: number }).status === 404,
  );

  // 3. Poll on Pod B -> authorization_pending (HTTP 400 from Feishu) maps to status='pending'
  const poll1 = await servicePodB.pollFeishuRegistration(ownerA, begun.registrationId);
  assert.equal(poll1.status, 'pending');
  assert.equal(poll1.intervalSeconds, 5);

  // 4. slow_down bumps intervalSeconds to 10
  const poll2 = await servicePodB.pollFeishuRegistration(ownerA, begun.registrationId);
  assert.equal(poll2.status, 'pending');
  assert.equal(poll2.intervalSeconds, 10);

  // 5. Poll completes -> atomically saves encrypted channel, switches domain from tenant_brand='lark',
  //    auto-adds open_id to allowedSenders (skipping /claim), triggers reload, and NEVER leaks client_secret!
  const poll3 = await servicePodB.pollFeishuRegistration(ownerA, begun.registrationId);
  assert.equal(poll3.status, 'completed');
  assert.equal(poll3.autoBoundOwner, true);
  assert.ok(poll3.channel);
  assert.equal(poll3.channel.platform, 'feishu');
  assert.equal(poll3.channel.name, 'Odi Personal Bot');
  assert.equal(poll3.channel.config.domain, 'lark');
  assert.equal(poll3.channel.config.ownerSenderId, 'ou_auto_owner_42');
  assert.deepEqual(poll3.channel.config.allowedSenders, ['ou_auto_owner_42']);
  assert.equal(poll3.channel.ownerClaimCode, undefined);
  assert.equal(JSON.stringify(poll3).includes('super-secret-never-sent-to-browser-9999'), false);
  assert.deepEqual(syncEvents, [{ channelId: poll3.channel.id, action: 'reload' }]);

  const stored = store.channels.get(poll3.channel.id)!;
  assert.equal(stored.credentials.appId, 'cli_quick_reg_001');
  assert.equal(stored.credentials.appSecret, 'super-secret-never-sent-to-browser-9999');

  // 6. Retrying poll after completion is idempotent and never creates a duplicate channel
  const pollRetry = await servicePodA.pollFeishuRegistration(ownerA, begun.registrationId);
  assert.equal(pollRetry.status, 'completed');
  assert.equal(pollRetry.channel?.id, poll3.channel.id);
  assert.equal(store.channels.size, 1);

  // 7. Route layer enforces auth + UUID validation and never trusts client-supplied device_code
  let activeRole: 'owner' | 'viewer' = 'owner';
  const app = new Hono<AuthEnv>();
  app.route('/channels', createChannelRoutes({
    service: servicePodA,
    auth: async (c, next) => {
      c.set('auth', {
        userId: ownerA.ownerId,
        workspaceId: ownerA.workspaceId,
        role: activeRole,
        scopes: ['projects:read', 'projects:write'],
        authType: 'session',
      } as never);
      await next();
    },
  }));

  const routeBegin = await app.request('/channels/feishu/registration/begin', {
    method: 'POST',
    body: JSON.stringify({ domain: 'lark' }),
  });
  assert.equal(routeBegin.status, 201);
  const routeBeginBody = await routeBegin.json() as { registrationId: string; domain: string };
  assert.equal(routeBeginBody.domain, 'lark');
  assert.ok(outboundCalls.some((c) => c.url === FEISHU_REGISTRATION_ENDPOINTS.lark));

  const badUuidPoll = await app.request('/channels/feishu/registration/not-a-uuid/poll', {
    method: 'POST',
    body: JSON.stringify({ device_code: 'attacker-injected' }),
  });
  assert.equal(badUuidPoll.status, 400);

  activeRole = 'viewer';
  const viewerBegin = await app.request('/channels/feishu/registration/begin', {
    method: 'POST',
    body: JSON.stringify({ domain: 'feishu' }),
  });
  assert.equal(viewerBegin.status, 403);
});

test('Feishu registration handles expired_token, access_denied, untrusted verification host, and encryption fail-closed', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  let mode: 'untrusted_url' | 'expired' | 'denied' = 'untrusted_url';
  let upstreamCalled = 0;

  const mockFetch: typeof fetch = async (_input, init) => {
    upstreamCalled += 1;
    const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
    if (params.get('action') === 'begin') {
      return Response.json({
        device_code: 'dc-edge-1',
        verification_uri_complete: mode === 'untrusted_url'
          ? 'https://evil.example.test/phish'
          : format({
              protocol: 'https:',
              hostname: 'open.larksuite.com',
              pathname: '/page/launcher',
              query: { user_code: 'EDGE-1' },
            }),
        expires_in: 600,
        interval: 5,
      });
    }
    if (mode === 'expired') {
      return Response.json({ error: 'expired_token' }, { status: 400 });
    }
    return Response.json({ error: 'access_denied', error_description: 'User cancelled' }, { status: 400 });
  };

  const router = createChannelRouter({
    store,
    coordinator,
    runner: makeStubRunner(),
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
  });

  // Fail-closed encryption guard must prevent calling Feishu upstream
  const unreadyService = createChannelService({
    store,
    coordinator,
    router,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
    assertEncryptionReady: () => {
      throw new Error('CHANNEL_ENCRYPTION_UNAVAILABLE');
    },
  });
  await assert.rejects(() => unreadyService.beginFeishuRegistration({ workspaceId: 'ws', ownerId: 'u' }, {}), /ENCRYPTION/);
  assert.equal(upstreamCalled, 0);

  const service = createChannelService({
    store,
    coordinator,
    router,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: mockFetch,
  });
  const owner = { workspaceId: 'ws', ownerId: 'u' };

  // Untrusted verification URL rejected
  await assert.rejects(() => service.beginFeishuRegistration(owner, { domain: 'lark' }));

  // expired_token -> returns status='expired' and cleans up session
  mode = 'expired';
  const expSession = await service.beginFeishuRegistration(owner, { domain: 'lark' });
  const expPoll = await service.pollFeishuRegistration(owner, expSession.registrationId);
  assert.equal(expPoll.status, 'expired');
  await assert.rejects(() => service.pollFeishuRegistration(owner, expSession.registrationId));

  // access_denied -> returns status='denied' and cleans up session
  mode = 'denied';
  const deniedSession = await service.beginFeishuRegistration(owner, { domain: 'lark' });
  const deniedPoll = await service.pollFeishuRegistration(owner, deniedSession.registrationId);
  assert.equal(deniedPoll.status, 'denied');
  assert.equal(deniedPoll.error, 'User cancelled');
});

test('Discord gateway requests 4609 intents by default, adds MESSAGE_CONTENT only when groupRequireMention=false, and stops reconnecting on fatal 4014', async () => {
  assert.equal(DISCORD_BASE_INTENTS, 4609);
  assert.equal(computeDiscordGatewayIntents({ groupRequireMention: true }), 4609);
  assert.equal(computeDiscordGatewayIntents(undefined), 4609);
  assert.equal(computeDiscordGatewayIntents({ groupRequireMention: false }), 4609 | DISCORD_MESSAGE_CONTENT_INTENT);

  assert.equal(
    buildDiscordBotInviteUrl('123456789012345678'),
    'https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=bot&permissions=117824',
  );
  assert.equal(buildDiscordBotInviteUrl('not-a-snowflake'), null);
  assert.equal(buildDiscordBotInviteUrl(''), null);

  const OriginalWebSocket = globalThis.WebSocket;
  const createdSockets: FakeDiscordSocket[] = [];
  const sentFrames: Array<Record<string, unknown>> = [];

  class FakeDiscordSocket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor(_url: string) {
      super();
      createdSockets.push(this);
      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }),
        }));
      });
    }
    send(raw: string) {
      sentFrames.push(JSON.parse(raw) as Record<string, unknown>);
    }
    close() {}
    emitClose(code: number, reason: string) {
      const evt = new Event('close');
      Object.defineProperty(evt, 'code', { value: code });
      Object.defineProperty(evt, 'reason', { value: reason });
      this.dispatchEvent(evt);
    }
  }

  globalThis.WebSocket = FakeDiscordSocket as unknown as typeof WebSocket;
  try {
    let gatewayFetches = 0;
    const mockFetch: typeof fetch = async () => {
      gatewayFetches += 1;
      return Response.json({ url: 'wss://gateway.discord.example.test' });
    };

    const makeDiscordChannel = (groupRequireMention: boolean): DecryptedChannel => ({
      id: 'ch-disc-1',
      workspaceId: 'ws-1',
      ownerId: 'u-1',
      platform: 'discord',
      name: 'Discord Bot',
      enabled: true,
      transport: 'discord_gateway',
      config: normalizeChannelConfig('discord', { groupRequireMention }),
      credentialsKeyVersion: 1,
      credentialsEncrypted: 'enc',
      credentials: { botToken: 'discord-tok-test' },
      webhookSecretHash: null,
      botIdentity: null,
      status: 'disconnected',
      lastError: null,
      lastConnectedAt: null,
      lastEventAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // 1. Default groupRequireMention=true sends intents=4609
    const t1 = await discordAdapter.startTransport!(
      makeDiscordChannel(true),
      { onInbound: async () => {}, onStatus: async () => {} },
      { fetchImpl: mockFetch },
    );
    await new Promise((r) => setTimeout(r, 15));
    const identify1 = sentFrames.find((f) => f.op === 2)?.d as { intents?: number } | undefined;
    assert.equal(identify1?.intents, 4609);
    await t1.stop();

    // 2. groupRequireMention=false sends intents=4609 | (1<<15), and fatal 4014 close reports error + stops reconnect
    sentFrames.length = 0;
    createdSockets.length = 0;
    gatewayFetches = 0;
    const statuses: Array<{ status: string; error?: string | null }> = [];
    const t2 = await discordAdapter.startTransport!(
      makeDiscordChannel(false),
      {
        onInbound: async () => {},
        onStatus: async (status, error) => {
          statuses.push({ status, error });
        },
      },
      { fetchImpl: mockFetch },
    );
    await new Promise((r) => setTimeout(r, 15));
    const identify2 = sentFrames.find((f) => f.op === 2)?.d as { intents?: number } | undefined;
    assert.equal(identify2?.intents, 4609 | DISCORD_MESSAGE_CONTENT_INTENT);

    createdSockets[0]!.emitClose(4014, 'Disallowed intent(s).');
    // A trailing error event after fatal 4014 close must NOT overwrite the 4014 error status.
    createdSockets[0]!.dispatchEvent(new Event('error'));
    await new Promise((r) => setTimeout(r, 30));

    const lastStatus = statuses[statuses.length - 1];
    assert.equal(lastStatus?.status, 'error');
    assert.match(lastStatus?.error ?? '', /4014/);
    assert.equal(
      classifyChannelError({ platform: 'discord', rawMessage: lastStatus?.error }).code,
      'DISCORD_INTENTS_REQUIRED',
    );
    assert.equal(gatewayFetches, 1, 'Fatal 4014 must stop blind reconnect loops');
    await t2.stop();
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }
});

test('Slack prefilled manifest URL, auto-generated 24h owner claim code, non-slash DM pairing, and bare /claim handling work end-to-end', async () => {
  const prefilled = buildSlackPrefilledAppUrl();
  const parsedUrl = new URL(prefilled);
  assert.equal(parsedUrl.origin, 'https://api.slack.com');
  assert.equal(parsedUrl.pathname, '/apps');
  assert.equal(parsedUrl.searchParams.get('new_app'), '1');
  const manifest = JSON.parse(parsedUrl.searchParams.get('manifest_json') ?? '{}') as {
    features: { app_home: { messages_tab_enabled: boolean; messages_tab_read_only_enabled: boolean } };
    oauth_config: { scopes: { bot: string[] } };
    settings: { socket_mode_enabled: boolean; interactivity: { is_enabled: boolean }; event_subscriptions: { bot_events: string[] } };
  };
  assert.equal(manifest.settings.socket_mode_enabled, true);
  assert.equal(manifest.settings.interactivity.is_enabled, true);
  assert.deepEqual(manifest.settings.event_subscriptions.bot_events, ['app_mention', 'message.im']);
  assert.equal(manifest.features.app_home.messages_tab_enabled, true);
  assert.equal(manifest.features.app_home.messages_tab_read_only_enabled, false);
  assert.ok(manifest.oauth_config.scopes.bot.includes('im:history'));

  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const odiTurns: string[] = [];
  const directTurns: string[] = [];
  const fakeSlackFetch: typeof fetch = async () =>
    Response.json({ ok: true, ts: '1700000000.000100' });

  const router = createChannelRouter({
    store,
    coordinator,
    runner: makeStubRunner((text) => directTurns.push(text)),
    personalAgent: {
      handleChannelTurn: async (_owner, input) => {
        odiTurns.push(input.text);
        return { text: `Odi heard: ${input.text}`, links: [], actions: [] };
      },
    },
    publicOrigin: 'https://studio.example.test',
    fetchImpl: fakeSlackFetch,
  });

  const service = createChannelService({
    store,
    coordinator,
    router,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: fakeSlackFetch,
  });

  const owner = { workspaceId: 'ws-slack', ownerId: 'owner-slack' };

  // 1. Manually creating a Slack channel with accessPolicy='pairing' and empty allowedSenders auto-generates a 24h owner claim code
  const created = await service.create(owner, {
    platform: 'slack',
    name: 'My Slack Bot',
    credentials: { botToken: 'xoxb-test', appToken: 'xapp-test' },
    config: { accessPolicy: 'pairing', allowedSenders: [] },
  });
  assert.ok(created.ownerClaimCode);
  assert.match(created.ownerClaimCode, /^[A-Z0-9]{8}$/);
  assert.equal(created.channel.ownerClaimCode?.code, created.ownerClaimCode);

  const listedBefore = await service.list(owner);
  assert.equal(listedBefore.channels[0]?.ownerClaimCode?.code, created.ownerClaimCode);

  const slackChannel = () => store.channels.get(created.channel.id)!;
  const fakeAdapter = {
    platform: 'slack' as const,
    testConnection: async () => ({ ok: true }),
    sendMessage: async () => ({ messageId: 'ts-1' }),
  };

  // 2. Unpaired DM sender sending a normal 8-letter English word ("anything") is NOT treated as an invalid code;
  //    instead it triggers normal pairing_required and issues an inbound pairing_request code.
  const strangerWord = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-stranger-word',
      chatId: 'D_STRANGER',
      threadKey: 'D_STRANGER',
      senderId: 'U_STRANGER',
      chatType: 'dm',
      isMentioned: true,
      text: 'anything',
    },
    { adapter: fakeAdapter },
  );
  assert.equal(strangerWord.handled, false);
  assert.equal(strangerWord.ignoredReason, 'pairing_required');

  // 3. Security invariant: stranger CANNOT self-claim their own inbound pairing_request code!
  const strangerPending = await store.findPendingPairingBySender(created.channel.id, 'U_STRANGER');
  assert.ok(strangerPending);
  const selfClaimAttempt = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-stranger-self-claim',
      chatId: 'D_STRANGER',
      threadKey: 'D_STRANGER',
      senderId: 'U_STRANGER',
      chatType: 'dm',
      isMentioned: true,
      text: strangerPending.code,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(selfClaimAttempt.handled, false);
  assert.equal(selfClaimAttempt.ignoredReason, 'pairing_invalid');
  assert.equal(slackChannel().config.allowedSenders.includes('U_STRANGER'), false);

  // 4. Bare `/claim` from unpaired user in pairing mode issues pairing code cleanly (NEVER replies "Usage: /join <INVITE_CODE>")
  const bareClaimUnpaired = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-bare-claim-unpaired',
      chatId: 'D_OWNER',
      threadKey: 'D_OWNER',
      senderId: 'U_OWNER',
      chatType: 'dm',
      isMentioned: true,
      text: '/claim',
    },
    { adapter: fakeAdapter },
  );
  assert.equal(bareClaimUnpaired.ignoredReason, 'pairing_required');
  assert.equal(bareClaimUnpaired.replies[0]?.text.includes('/join'), false);

  // 5. Unpaired sender in GROUP chat cannot redeem an OWNER claim code via bare 8-char code (owner claim stays DM-only)
  const groupBareAttempt = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-group-bare',
      chatId: 'C_GROUP',
      threadKey: 'C_GROUP',
      senderId: 'U_OWNER',
      chatType: 'group',
      isMentioned: true,
      text: created.ownerClaimCode,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(groupBareAttempt.handled, false);
  assert.equal(groupBareAttempt.ignoredReason, 'pairing_required');

  // 6. Owner pastes the bare 8-char code in DM (lowercase, no slash — Slack-safe!) -> auto-binds as owner!
  const ownerClaimRes = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-owner-bare-claim',
      chatId: 'D_OWNER',
      threadKey: 'D_OWNER',
      senderId: 'U_OWNER',
      chatType: 'dm',
      isMentioned: true,
      text: created.ownerClaimCode.toLowerCase(),
    },
    { adapter: fakeAdapter },
  );
  assert.equal(ownerClaimRes.handled, true);
  assert.deepEqual(slackChannel().config.allowedSenders, ['U_OWNER']);
  assert.deepEqual(slackChannel().config.collaboratorSenders ?? [], []);

  // Once bound, ownerClaimCode disappears from list()
  const listedAfter = await service.list(owner);
  assert.equal(listedAfter.channels[0]?.ownerClaimCode, undefined);

  // 7. Paired owner sending bare `/claim` gets friendly already-bound reply (NOT `/join` usage)
  const bareClaimPaired = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-bare-claim-paired',
      chatId: 'D_OWNER',
      threadKey: 'D_OWNER',
      senderId: 'U_OWNER',
      chatType: 'dm',
      isMentioned: true,
      text: '/claim',
    },
    { adapter: fakeAdapter },
  );
  assert.equal(bareClaimPaired.handled, true);
  assert.match(bareClaimPaired.replies[0]?.text ?? '', /already paired/i);

  // 8. Paired owner sending "claim something", "join team", or 8-char "DESIGNER" routes normally to Odi!
  for (const [idx, msg] of ['claim my coffee', 'join design review', 'DESIGNER'].entries()) {
    const res = await router.handleInbound(
      slackChannel(),
      {
        channelId: created.channel.id,
        platform: 'slack',
        eventId: `ev-paired-chat-${idx}`,
        chatId: 'D_OWNER',
        threadKey: 'D_OWNER',
        senderId: 'U_OWNER',
        chatType: 'dm',
        isMentioned: true,
        text: msg,
      },
      { adapter: fakeAdapter },
    );
    assert.equal(res.handled, true);
  }
  assert.deepEqual(odiTurns, ['claim my coffee', 'join design review', 'DESIGNER']);

  // 9. Unpaired collaborator can redeem invite code with non-slash `join <code>` and `claim <code>` in DM
  const invite1 = await service.createCollaboratorInvite(owner, created.channel.id, 'Teammate 1');
  const collabJoin1 = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-collab-nonslash-join',
      chatId: 'D_COLLAB_1',
      threadKey: 'D_COLLAB_1',
      senderId: 'U_COLLAB_1',
      chatType: 'dm',
      isMentioned: true,
      text: `join ${invite1.pairing.code.toLowerCase()}`,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(collabJoin1.handled, true);
  assert.equal(slackChannel().config.allowedSenders.includes('U_COLLAB_1'), true);
  assert.equal((slackChannel().config.collaboratorSenders ?? []).includes('U_COLLAB_1'), true);

  const invite2 = await service.createCollaboratorInvite(owner, created.channel.id, 'Teammate 2');
  const collabClaim2 = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-collab-nonslash-claim',
      chatId: 'D_COLLAB_2',
      threadKey: 'D_COLLAB_2',
      senderId: 'U_COLLAB_2',
      chatType: 'dm',
      isMentioned: true,
      text: `claim ${invite2.pairing.code}`,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(collabClaim2.handled, true);
  assert.equal(slackChannel().config.allowedSenders.includes('U_COLLAB_2'), true);
  assert.equal((slackChannel().config.collaboratorSenders ?? []).includes('U_COLLAB_2'), true);

  // 10. Unpaired collaborator in GROUP chat can redeem an invite via `@Bot <8-char code>` (and `@Bot join <code>`),
  //     while unmentioned group messages remain ignored when groupRequireMention is true.
  const inviteGroupBare = await service.createCollaboratorInvite(owner, created.channel.id, 'Group Teammate 1');
  const groupUnmentioned = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-collab-group-unmentioned',
      chatId: 'C_GROUP',
      threadKey: 'C_GROUP',
      senderId: 'U_COLLAB_G1',
      chatType: 'group',
      isMentioned: false,
      text: inviteGroupBare.pairing.code,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(groupUnmentioned.handled, false);
  assert.equal(groupUnmentioned.ignoredReason, 'mention_required');
  assert.equal(slackChannel().config.allowedSenders.includes('U_COLLAB_G1'), false);

  const groupMentionedBare = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-collab-group-bare',
      chatId: 'C_GROUP',
      threadKey: 'C_GROUP',
      senderId: 'U_COLLAB_G1',
      chatType: 'group',
      isMentioned: true,
      text: inviteGroupBare.pairing.code.toLowerCase(),
    },
    { adapter: fakeAdapter },
  );
  assert.equal(groupMentionedBare.handled, true);
  assert.equal(slackChannel().config.allowedSenders.includes('U_COLLAB_G1'), true);
  assert.equal((slackChannel().config.collaboratorSenders ?? []).includes('U_COLLAB_G1'), true);
  assert.equal((await store.findPairingById(created.channel.id, inviteGroupBare.pairing.id))?.status, 'used');

  const inviteGroupJoin = await service.createCollaboratorInvite(owner, created.channel.id, 'Group Teammate 2');
  const groupMentionedJoin = await router.handleInbound(
    slackChannel(),
    {
      channelId: created.channel.id,
      platform: 'slack',
      eventId: 'ev-collab-group-join',
      chatId: 'C_GROUP',
      threadKey: 'C_GROUP',
      senderId: 'U_COLLAB_G2',
      chatType: 'group',
      isMentioned: true,
      text: `join ${inviteGroupJoin.pairing.code}`,
    },
    { adapter: fakeAdapter },
  );
  assert.equal(groupMentionedJoin.handled, true);
  assert.equal(slackChannel().config.allowedSenders.includes('U_COLLAB_G2'), true);
  assert.equal((slackChannel().config.collaboratorSenders ?? []).includes('U_COLLAB_G2'), true);

  // Creating a channel with non-empty allowedSenders or open policy must NOT create an ownerClaimCode
  const openCh = await service.create(owner, {
    platform: 'discord',
    credentials: { botToken: 'disc-open-tok' },
    config: { accessPolicy: 'open' },
  });
  assert.equal(openCh.ownerClaimCode, undefined);
  assert.equal(openCh.channel.ownerClaimCode, undefined);
  assert.equal(directTurns.length, 0);
});

test('Service preserves ownerClaimCode on update/toggle, expires stale owner codes once an owner binds, and probes Discord botIdentity on create', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const fakeFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/users/@me')) {
      return Response.json({ id: '998877665544332211', username: 'odi_discord_bot', global_name: 'Odi Discord' });
    }
    return Response.json({ ok: true });
  };
  const router = createChannelRouter({
    store,
    coordinator,
    runner: makeStubRunner(),
    publicOrigin: 'https://studio.example.test',
    fetchImpl: fakeFetch,
  });
  const service = createChannelService({
    store,
    coordinator,
    router,
    publicOrigin: 'https://studio.example.test',
    fetchImpl: fakeFetch,
  });
  const owner = { workspaceId: 'ws-sec', ownerId: 'owner-sec' };

  // 1. Creating a Discord channel resolves botIdentity eagerly AND creates a 24h owner claim code.
  const created = await service.create(owner, {
    platform: 'discord',
    name: 'Discord Eager Invite',
    credentials: { botToken: 'disc-eager-tok' },
    config: { accessPolicy: 'pairing', allowedSenders: [] },
  });
  assert.equal(created.channel.botIdentity?.botId, '998877665544332211');
  assert.ok(created.ownerClaimCode);
  const originalOwnerCode = created.ownerClaimCode;

  // 2. Toggling enabled off & on via update() must preserve ownerClaimCode on returned summary.
  const disabled = await service.update(owner, created.channel.id, { enabled: false });
  assert.equal(disabled.channel.ownerClaimCode?.code, originalOwnerCode);
  const reenabled = await service.update(owner, created.channel.id, { enabled: true });
  assert.equal(reenabled.channel.ownerClaimCode?.code, originalOwnerCode);

  // 3. Even after 12 inbound stranger requests, findActiveOwnerClaimCode still finds the owner code (>10 limit).
  for (let i = 0; i < 12; i += 1) {
    await store.createPairing({
      channelId: created.channel.id,
      kind: 'pairing_request',
      code: `STRNG${String(i).padStart(3, '0')}`,
      externalSenderId: `U_STRANGER_${i}`,
      externalSenderName: `Stranger ${i}`,
      role: 'owner',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    });
  }
  const listedWithMany = await service.list(owner);
  assert.equal(listedWithMany.channels[0]?.ownerClaimCode?.code, originalOwnerCode);

  // 4. Owner approves an inbound pairing request in Studio -> stale unbound owner claim code MUST expire
  //    and CANNOT be redeemed by a stranger to hijack owner privileges!
  const ownerInbound = await store.createPairing({
    channelId: created.channel.id,
    kind: 'pairing_request',
    code: 'INBOWN01',
    externalSenderId: 'U_REAL_OWNER',
    externalSenderName: 'Real Owner',
    role: 'owner',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const approved = await service.decidePairing(owner, created.channel.id, ownerInbound.id, true);
  assert.deepEqual(approved.channel.config.allowedSenders, ['U_REAL_OWNER']);
  assert.equal(approved.channel.ownerClaimCode, undefined);

  const staleRecord = await store.findPairingByCode(created.channel.id, originalOwnerCode);
  assert.equal(staleRecord?.status, 'expired');

  // Even if a stale unbound owner code somehow remained pending in DB, router rejects redemption once owner exists.
  const forcedStale = await store.createPairing({
    channelId: created.channel.id,
    kind: 'pairing_request',
    code: 'STALE999',
    externalSenderId: null,
    externalSenderName: 'Owner',
    role: 'owner',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const hijackAttempt = await router.handleInbound(
    store.channels.get(created.channel.id)!,
    {
      channelId: created.channel.id,
      platform: 'discord',
      eventId: 'ev-hijack-owner',
      chatId: 'dm-attacker',
      threadKey: 'dm-attacker',
      senderId: 'U_ATTACKER',
      chatType: 'dm',
      isMentioned: true,
      text: forcedStale.code,
    },
    {
      adapter: {
        platform: 'discord',
        testConnection: async () => ({ ok: true }),
        sendMessage: async () => ({ messageId: 'm-1' }),
      },
    },
  );
  assert.equal(hijackAttempt.handled, false);
  assert.equal(hijackAttempt.ignoredReason, 'pairing_invalid');
  assert.equal(store.channels.get(created.channel.id)!.config.allowedSenders.includes('U_ATTACKER'), false);
  assert.equal((await store.findPairingById(created.channel.id, forcedStale.id))?.status, 'expired');

  // 5. On an unbound channel:
  //    - Group slash commands (/claim CODE, /join CODE) CANNOT redeem an owner claim code (and leave it pending)
  //    - Collaborator invite joining BEFORE the owner claims must NOT hide or expire ownerClaimCode
  //    - Collaborator slash commands (/join COLLAB) STILL work in groups
  //    - Owner redeeming via DM (`join <OWNER_CODE>`) succeeds and clears ownerClaimCode
  const unboundCh = await service.create(owner, {
    platform: 'slack',
    name: 'Slack Join Owner Test',
    credentials: { botToken: 'xoxb-1', appToken: 'xapp-1' },
    config: { accessPolicy: 'pairing', allowedSenders: [] },
  });
  assert.ok(unboundCh.ownerClaimCode);
  const slackStubAdapter = {
    platform: 'slack' as const,
    testConnection: async () => ({ ok: true }),
    sendMessage: async () => ({ messageId: 'm-2' }),
  };

  // 5a. Group /claim and /join with owner claim code must be rejected without expiring the code
  for (const [idx, cmdText] of [
    `/claim ${unboundCh.ownerClaimCode}`,
    `/join ${unboundCh.ownerClaimCode}`,
  ].entries()) {
    const groupOwnerSlash = await router.handleInbound(
      store.channels.get(unboundCh.channel.id)!,
      {
        channelId: unboundCh.channel.id,
        platform: 'slack',
        eventId: `ev-group-owner-slash-${idx}`,
        chatId: 'C_GROUP_SEC',
        threadKey: 'C_GROUP_SEC',
        senderId: `U_GROUP_STRANGER_${idx}`,
        chatType: 'group',
        isMentioned: idx === 0,
        text: cmdText,
      },
      { adapter: slackStubAdapter },
    );
    assert.equal(groupOwnerSlash.handled, false);
    assert.equal(groupOwnerSlash.ignoredReason, 'pairing_invalid');
    assert.equal(
      store.channels.get(unboundCh.channel.id)!.config.allowedSenders.includes(`U_GROUP_STRANGER_${idx}`),
      false,
    );
    assert.equal(
      (await store.findPairingByCode(unboundCh.channel.id, unboundCh.ownerClaimCode))?.status,
      'pending',
    );
  }

  // 5b. Collaborator joins via group `/join <COLLAB_CODE>` BEFORE owner claims -> ownerClaimCode stays visible & active
  const preOwnerInvite = await service.createCollaboratorInvite(owner, unboundCh.channel.id, 'Early Teammate');
  const groupCollabSlash = await router.handleInbound(
    store.channels.get(unboundCh.channel.id)!,
    {
      channelId: unboundCh.channel.id,
      platform: 'slack',
      eventId: 'ev-group-collab-slash',
      chatId: 'C_GROUP_SEC',
      threadKey: 'C_GROUP_SEC',
      senderId: 'U_EARLY_COLLAB',
      chatType: 'group',
      isMentioned: true,
      text: `/join ${preOwnerInvite.pairing.code}`,
    },
    { adapter: slackStubAdapter },
  );
  assert.equal(groupCollabSlash.handled, true);
  assert.deepEqual(store.channels.get(unboundCh.channel.id)!.config.allowedSenders, ['U_EARLY_COLLAB']);
  assert.deepEqual(store.channels.get(unboundCh.channel.id)!.config.collaboratorSenders, ['U_EARLY_COLLAB']);

  const listedBeforeOwner = await service.list(owner);
  const collabOnlyListed = listedBeforeOwner.channels.find((ch) => ch.id === unboundCh.channel.id);
  assert.equal(collabOnlyListed?.ownerClaimCode?.code, unboundCh.ownerClaimCode);
  const fetchedBeforeOwner = await service.get(owner, unboundCh.channel.id);
  assert.equal(fetchedBeforeOwner.channel.ownerClaimCode?.code, unboundCh.ownerClaimCode);

  // Updating settings on a collaborator-only channel must preserve ownerClaimCode and NOT expire it
  const updatedCollabOnly = await service.update(owner, unboundCh.channel.id, {
    name: 'Slack Join Owner Test Renamed',
    config: { groupRequireMention: false },
  });
  assert.equal(updatedCollabOnly.channel.ownerClaimCode?.code, unboundCh.ownerClaimCode);
  assert.equal(
    (await store.findPairingByCode(unboundCh.channel.id, unboundCh.ownerClaimCode))?.status,
    'pending',
  );

  // Switching open -> pairing on a collaborator-only channel regenerates an ownerClaimCode since no owner is bound
  await service.update(owner, unboundCh.channel.id, { config: { accessPolicy: 'open' } });
  assert.equal(
    (await store.findPairingByCode(unboundCh.channel.id, unboundCh.ownerClaimCode))?.status,
    'expired',
  );
  const backToPairing = await service.update(owner, unboundCh.channel.id, { config: { accessPolicy: 'pairing' } });
  assert.ok(backToPairing.channel.ownerClaimCode?.code);
  const activeOwnerCode = backToPairing.channel.ownerClaimCode.code;

  // 5c. Owner redeems `join <OWNER_CODE>` in DM -> succeeds, binds owner alongside collaborator, and hides ownerClaimCode
  const joinOwnerRes = await router.handleInbound(
    store.channels.get(unboundCh.channel.id)!,
    {
      channelId: unboundCh.channel.id,
      platform: 'slack',
      eventId: 'ev-join-owner-code',
      chatId: 'D_OWN2',
      threadKey: 'D_OWN2',
      senderId: 'U_OWNER_2',
      chatType: 'dm',
      isMentioned: true,
      text: `join ${activeOwnerCode}`,
    },
    { adapter: slackStubAdapter },
  );
  assert.equal(joinOwnerRes.handled, true);
  assert.deepEqual(store.channels.get(unboundCh.channel.id)!.config.allowedSenders, ['U_EARLY_COLLAB', 'U_OWNER_2']);
  assert.deepEqual(store.channels.get(unboundCh.channel.id)!.config.collaboratorSenders, ['U_EARLY_COLLAB']);
  assert.equal((await service.get(owner, unboundCh.channel.id)).channel.ownerClaimCode, undefined);

  // 5d. Bound owner redeeming a collaborator invite (or getting approved on a collaborator pairing request)
  //     must preserve their non-collaborator owner status so the channel stays owned.
  const ownerSelfInvite = await service.createCollaboratorInvite(owner, unboundCh.channel.id, 'Self Test');
  const ownerRedeemInvite = await router.handleInbound(
    store.channels.get(unboundCh.channel.id)!,
    {
      channelId: unboundCh.channel.id,
      platform: 'slack',
      eventId: 'ev-owner-redeem-collab-invite',
      chatId: 'C_GROUP_SEC',
      threadKey: 'C_GROUP_SEC',
      senderId: 'U_OWNER_2',
      chatType: 'group',
      isMentioned: true,
      text: `/join ${ownerSelfInvite.pairing.code}`,
    },
    { adapter: slackStubAdapter },
  );
  assert.equal(ownerRedeemInvite.handled, true);
  assert.deepEqual(store.channels.get(unboundCh.channel.id)!.config.collaboratorSenders, ['U_EARLY_COLLAB']);
  await service.update(owner, unboundCh.channel.id, { config: { accessPolicy: 'open' } });
  const stillOwnedAfterToggle = await service.update(owner, unboundCh.channel.id, { config: { accessPolicy: 'pairing' } });
  assert.equal(stillOwnedAfterToggle.channel.ownerClaimCode, undefined);

  const ownerCollabPairing = await store.createPairing({
    channelId: unboundCh.channel.id,
    kind: 'pairing_request',
    code: 'OWNCLB01',
    externalSenderId: 'U_OWNER_2',
    externalSenderName: 'Owner 2',
    role: 'collaborator',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const ownerPairingDecided = await service.decidePairing(owner, unboundCh.channel.id, ownerCollabPairing.id, true);
  assert.deepEqual(ownerPairingDecided.channel.config.collaboratorSenders, ['U_EARLY_COLLAB']);
  assert.equal(ownerPairingDecided.channel.ownerClaimCode, undefined);

  // 6. Feishu registration Redis lock enforces token-checked unlock so a slow holder cannot release a newer lock.
  const fakeRedis = makeFakeRedis();
  const regStore = createRedisFeishuRegistrationStore(fakeRedis);
  const token1 = await regStore.acquireLock('reg-lock-1', 5000);
  assert.ok(token1);
  assert.equal(await regStore.acquireLock('reg-lock-1', 5000), null);
  await regStore.releaseLock('reg-lock-1', 'wrong-token');
  assert.equal(await regStore.acquireLock('reg-lock-1', 5000), null, 'Wrong token must not release lock');
  await regStore.releaseLock('reg-lock-1', token1);
  assert.ok(await regStore.acquireLock('reg-lock-1', 5000), 'Matching token releases lock');
});

test('Legacy open Feishu membership edits preserve unbound state and the original private claim', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const turns: string[] = [];
  const publicOrigin = 'https://studio.example.test';
  const router = createChannelRouter({
    store, coordinator, publicOrigin, runner: makeStubRunner(text => turns.push(text)),
    personalAgent: { handleChannelTurn: async () => { throw new Error('unexpected Personal Agent'); } } as never,
    fetchImpl: async () => Response.json({ code: 0, tenant_access_token: 'mock', data: { message_id: 'om_test' } }),
  });
  const owner = { workspaceId: 'ws', ownerId: 'creator' };
  const service = createChannelService({ store, coordinator, router, publicOrigin });
  const { channel: { id }, ownerClaimCode } = await service.create(owner, {
    platform: 'feishu', credentials: { appId: 'cli_legacy', appSecret: 'mock' },
  });
  delete store.channels.get(id)!.config.ownerSenderId;
  const row = (await store.findPairingByCode(id, ownerClaimCode!))!;
  store.pairings.set(row.id, { ...row, code: 'ABC12345' });
  await service.update(owner, id, { config: { allowedSenders: ['ou_member'] } });
  const saved = (await service.get(owner, id)).channel;
  assert.equal(saved.config.ownerSenderId, null);
  assert.equal(saved.ownerClaimCode?.code, 'ABC12345');
  const send = (senderId: string, text: string, chatType: 'dm' | 'group' = 'dm') =>
    router.handleInbound(store.channels.get(id)!, {
      platform: 'feishu', eventId: senderId + chatType + text, channelId: id, chatId: 'oc_legacy', threadKey: 'oc_legacy',
      chatType, isMentioned: true, senderId, text,
    });
  await send('ou_member', 'ODI-2025');
  await send('ou_member', '（ODI-1234-ABCD）。');
  assert.deepEqual(turns, ['ODI-2025']);
  assert.equal((await send('ou_real', 'ABC12345')).handled, true);
  const stale = { ownerSenderId: null, ownerBindingId: null };
  await assert.rejects(service.issueOwnerClaim(owner, id, stale), { code: 'REVISION_CONFLICT' });
  assert.equal((await service.update(owner, id, { name: 'New name' })).channel.config.ownerSenderId, 'ou_real');
  const realUpdate = store.update;
  let fresh = '';
  store.update = async (...args) => {
    const updated = await realUpdate(...args);
    if (args[2].name === 'Delayed') {
      fresh = (await service.issueOwnerClaim(owner, id, { ...stale, ownerSenderId: 'ou_real' })).channel.ownerClaimCode!.code;
    }
    return updated;
  };
  await service.update(owner, id, { name: 'Delayed' });
  assert.ok(fresh);
  assert.equal((await service.get(owner, id)).channel.ownerClaimCode?.code, fresh);
  const updateStatus = store.updatePairingStatus;
  store.updatePairingStatus = async (...args) => {
    if (args[2] !== 'expired') return updateStatus(...args);
    assert.equal((await send('ou_new', fresh)).handled, true);
    return null;
  };
  const leak = await send('ou_member', fresh + '！', 'group');
  assert.match(leak.replies[0]!.text, /可能已被使用/);
  assert.equal((await service.get(owner, id)).channel.config.ownerSenderId, 'ou_new');
});

test('Open Feishu channels keep owner redemption private, single-use and independent of access', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const turns: string[] = [];
  const router = createChannelRouter({
    store, coordinator, runner: makeStubRunner((text) => turns.push(text)), publicOrigin: 'https://studio.example.test',
    fetchImpl: async () => Response.json({ code: 0, tenant_access_token: 'mock', data: { message_id: 'om_sent' } }),
  });
  const owner = { workspaceId: 'ws', ownerId: 'creator' };
  const service = createChannelService({ store, coordinator, router, publicOrigin: 'https://studio.example.test' });
  const created = await service.create(owner, {
    platform: 'feishu', credentials: { appId: 'cli_test', appSecret: 'mock' },
    config: { accessPolicy: 'open', allowedSenders: ['ou_member'], collaboratorSenders: ['ou_member'] },
  });
  const id = created.channel.id;
  assert.equal(created.channel.config.paidGenerationPolicy, 'auto');
  const spoof = await service.update(owner, id, { config: { ownerSenderId: 'ou_spoof' } });
  assert.equal(spoof.channel.config.ownerSenderId, null);
  const code = created.ownerClaimCode;
  assert.ok(code);
  assert.equal((await service.list({ ...owner, ownerId: 'other' })).channels.length, 0);
  await assert.rejects(service.get({ ...owner, ownerId: 'other' }, id));
  assert.equal((await service.update(owner, id, { config: { accessPolicy: 'allowlist' } })).channel.ownerClaimCode?.code, code);
  await service.update(owner, id, { config: { accessPolicy: 'open' } });
  let seq = 0;
  const send = async (senderId: string, text: string, chatType: 'dm' | 'group' = 'dm') =>
    router.handleInbound(store.channels.get(id)!, {
      platform: 'feishu', channelId: id, chatId: 'oc_test', threadKey: 'oc_test',
      chatType, eventId: String(++seq), isMentioned: true, senderId, text,
    });
  assert.equal((await send('ou_member', code)).handled, false);
  assert.equal((await send('unknown', code)).handled, false);
  assert.equal((await send('ou_stranger', '/claim WRONG123')).handled, false);
  const leak = await send('ou_stranger', '帮我绑定 ' + code.toLowerCase() + ' 谢谢', 'group');
  assert.equal(leak.handled, false);
  assert.match(leak.replies[0]!.text, /已失效/);
  assert.equal(JSON.stringify(leak.replies).includes(code), false);
  assert.equal((await send('ou_member', 'ODI-WXYZ-1234')).handled, false);
  assert.equal((await send('ou_stranger', code)).handled, false);
  assert.equal((await service.list(owner)).channels[0]?.ownerClaimCode, undefined);
  await assert.rejects(service.issueOwnerClaim({ ...owner, ownerId: 'other' }, id));
  const busy = (await service.issueOwnerClaim(owner, id)).channel.ownerClaimCode!;
  await router.handleConcurrencyLimited(store.channels.get(id)!, {
    platform: 'feishu', channelId: id, chatId: 'oc_test', threadKey: 'oc_test',
    chatType: 'group', eventId: 'busy', isMentioned: false, senderId: 'ou_owner', text: '/claim ' + busy.code,
  });
  assert.equal((await store.findPairingByCode(id, busy.code))?.status, 'expired');
  const replacement = (await service.issueOwnerClaim(owner, id)).channel.ownerClaimCode;
  assert.ok(replacement && replacement.code !== code);
  const row = await store.findPairingByCode(id, replacement.code);
  assert.ok(row);
  store.pairings.set(row.id, { ...row, expiresAt: new Date(0).toISOString() });
  assert.equal((await send('ou_stranger', replacement.code)).handled, false);
  assert.equal((await service.get(owner, id)).channel.ownerClaimCode, undefined);
  const fresh = (await service.issueOwnerClaim(owner, id)).channel.ownerClaimCode?.code;
  assert.ok(fresh && fresh !== replacement.code);
  const claims = await Promise.all([send('ou_owner', fresh.toLowerCase()), send('ou_owner', fresh)]);
  assert.equal(claims.filter((r) => r.handled).length, 1);
  assert.equal((await send('ou_stranger', fresh)).handled, false);
  const bound = (await service.get(owner, id)).channel;
  assert.equal(bound.ownerClaimCode, undefined);
  assert.deepEqual(bound.config.allowedSenders.sort(), ['ou_member', 'ou_owner']);
  assert.deepEqual(bound.config.collaboratorSenders, ['ou_member']);
  assert.deepEqual(turns, []);
  await send('ou_stranger', 'abcdefgh');
  assert.deepEqual(turns, ['abcdefgh']);
  assert.equal(bound.config.ownerSenderId, 'ou_owner');
  const original = store.createPairing;
  store.createPairing = async () => { throw new Error('unavailable'); };
  await assert.rejects(service.issueOwnerClaim(owner, id));
  assert.equal((await service.get(owner, id)).channel.config.ownerSenderId, 'ou_owner');
  store.createPairing = original;
  const update = store.update;
  store.update = async () => null;
  await assert.rejects(service.update(owner, id, { name: 'conflict' }), { code: 'REVISION_CONFLICT' });
  store.update = update;
  const rotated = await service.update(owner, id, { credentials: { appSecret: 'new-secret' } });
  assert.equal(rotated.channel.config.ownerSenderId, null);
  assert.deepEqual(rotated.channel.config.allowedSenders, []);
  assert.ok(rotated.channel.ownerClaimCode);
  const ask = await service.update(owner, id, { config: { paidGenerationPolicy: 'ask' } });
  assert.equal(ask.channel.config.paidGenerationPolicy, 'ask');
  assert.equal((await service.update(owner, id, { name: 'Same app' })).channel.config.paidGenerationPolicy, 'ask');
});

test('Feishu quick registration without a scanner identity issues the fallback owner code', async () => {
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const owner = { workspaceId: 'ws', ownerId: 'user' };
  const router = createChannelRouter({ store, coordinator, runner: makeStubRunner(), publicOrigin: 'https://studio.example.test' });
  const service = createChannelService({
    store, coordinator, router, publicOrigin: 'https://studio.example.test',
    fetchImpl: async (url, init) => {
      const action = new URLSearchParams(String(init?.body)).get('action');
      if (action === 'begin') return Response.json({
        device_code: 'test', user_code: 'sample', expires_in: 600, interval: 5,
        verification_uri_complete: format({
          protocol: 'https:', hostname: 'open.feishu.cn', pathname: '/page/launcher', query: { user_code: 'sample' },
        }),
      });
      if (action === 'poll') return Response.json({ client_id: 'cli_sample', client_secret: 'mock' });
      if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'mock' });
      return Response.json({ code: 0, bot: { open_id: 'ou_bot' } });
    },
  });
  const start = await service.beginFeishuRegistration(owner, {});
  const result = await service.pollFeishuRegistration(owner, start.registrationId);
  assert.equal(result.autoBoundOwner, false);
  assert.equal(result.channel?.config.paidGenerationPolicy, 'auto');
  assert.equal(result.channel?.config.accessPolicy, 'open');
  assert.deepEqual(result.channel.config.allowedSenders, []);
  assert.ok(result.channel.ownerClaimCode?.code);
});


test('Feishu usage reads only exact positive media debits across both workspace usage projections', async () => {
  const { createUsageReader } = await import('../../src/channels/feishu-usage.ts');
  const debit = {
    type: 'model_usage', usageType: 'payg', balanceImpact: 'debit', amountUsd: '-0.0025',
    chargeCredits: '25', listChargeCredits: '900', actorMemberId: 'member', settlementWaived: false,
  };
  const entries = [
    { ...debit, id: 'other-user-job' }, { ...debit, id: 'workspace-usage:a' }, { ...debit, id: 'b' },
    { ...debit, id: 'c', settlementWaived: true }, { ...debit, id: 'd', usageType: 'design_plan' },
    { ...debit, id: 'e', actorMemberId: 'other' }, { ...debit, id: 'f', chargeCredits: undefined },
    { ...debit, id: 'g', amountUsd: '0.0000' }, { ...debit, id: 'h', chargeCredits: '900' },
    { ...debit, id: 'i' }, { ...debit, id: 'i' },
  ];
  let workspaceId = 'external';
  const read = createUsageReader({
    apiUrl: 'https://api.example.test', internalToken: 'fake',
    resolveIdentity: async () => ({
      appUserId: 'user', externalWorkspaceId: 'external', amrWorkspaceMemberId: 'member',
    } as import('../../src/channels/cloud-runtime-helpers.ts').ResolvedOwnerAmrIdentity),
    fetchImpl: async (url, init) => {
      assert.deepEqual(new URL(String(url)).pathname.split('/').slice(1),
        ['api', 'internal', 'admin', 'users', 'user', 'workspaces', 'external', 'usage']);
      assert.equal(new Headers(init?.headers).get('x-internal-token'), 'fake');
      return Response.json({ workspaceId, entries });
    },
  });
  const owner = { workspaceId: 'local', ownerId: 'creator' };
  assert.deepEqual([...await read(owner, [...'abcdefghi'])], [['a', '25'], ['b', '25']]);
  workspaceId = 'different';
  assert.equal((await read(owner, ['a'])).size, 0);
});

test('Feishu usage only scans the turn window even for a workspace with years of history', async () => {
  const { createUsageReader } = await import('../../src/channels/feishu-usage.ts');
  const startedAt = Date.now() - 120_000;
  const debit = { type: 'model_usage', usageType: 'payg', balanceImpact: 'debit', actorMemberId: 'member',
    settlementWaived: false, createdAt: new Date(startedAt).toISOString() };
  const entries = [
    { ...debit, id: 'first', amountUsd: '-0.01', chargeCredits: '100' },
    { ...debit, id: 'second', amountUsd: '-0.002500', chargeCredits: '25' },
    { ...debit, id: 'fraction', amountUsd: '-0.002501', chargeCredits: '25' },
    ...Array.from({ length: 1200 }, (_, i) => ({ ...debit, id: 'old' + i,
      createdAt: new Date(startedAt - 86400000 - i).toISOString() })),
  ];
  let calls = 0;
  const read = createUsageReader({
    apiUrl: 'https://api.example.test', internalToken: 'fake',
    resolveIdentity: async () => ({
      appUserId: 'user', externalWorkspaceId: 'external', amrWorkspaceMemberId: 'member',
    } as import('../../src/channels/cloud-runtime-helpers.ts').ResolvedOwnerAmrIdentity),
    fetchImpl: async url => {
      calls++;
      const params = new URL(String(url)).searchParams;
      const from = Date.parse(params.get('from')!);
      assert.equal(from, startedAt - 300_000);
      assert.ok(Date.parse(params.get('to')!) > startedAt);
      const rows = entries.filter(r => Date.parse(r.createdAt) >= from);
      return Response.json({ workspaceId: 'external', entries: rows.slice(0, 100),
        nextCursor: rows.length > 100 ? 'more' : null });
    },
  });
  assert.deepEqual([...await read({ ownerId: 'u', workspaceId: 'ws' }, ['first', 'second', 'fraction'], startedAt)],
    [['first', '100'], ['second', '25']]);
  assert.equal(calls, 1);
  const overflowing = createUsageReader({
    apiUrl: 'https://api.example.test', internalToken: 'fake',
    resolveIdentity: async () => ({
      appUserId: 'user', externalWorkspaceId: 'external', amrWorkspaceMemberId: 'member',
    } as import('../../src/channels/cloud-runtime-helpers.ts').ResolvedOwnerAmrIdentity),
    fetchImpl: async () => Response.json({ workspaceId: 'external', entries: [], nextCursor: String(++calls) }),
  });
  await assert.rejects(overflowing({ ownerId: 'u', workspaceId: 'ws' }, ['first'], startedAt),
    { name: 'UnrecoverableError' });
  assert.equal(calls, 11);
});

test('Group usage receipts go to the bound owner once without prompts, estimates or links', async () => {
  const { notifyFeishuUsage } = await import('../../src/channels/feishu-usage.ts');
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const owner = { workspaceId: 'ws', ownerId: 'creator' };
  const deps = {
    store, coordinator, runner: makeStubRunner(), publicOrigin: 'https://studio.example.test',
    readUsage: async () => new Map([['job', '123']]),
    fetchImpl: async (url: RequestInfo | URL) => {
      if (String(url).includes('/members?')) {
        const next = new URL(String(url)).searchParams.has('page_token');
        return Response.json({ code: 0, data: next
          ? { items: [{ member_id: 'ou_member', name: '吴嘉玲' }] }
          : { items: [{ member_id: 'ou_other', name: '其他成员' }], has_more: true, page_token: 'next' },
        });
      }
      return Response.json({ code: 0, tenant_access_token: 'mock', data: { name: '产品群' } });
    },
  };
  const service = createChannelService({ ...deps, router: createChannelRouter(deps) });
  const created = await service.create(owner, {
    platform: 'feishu', credentials: { appId: 'cli_usage', appSecret: 'mock' },
    config: { accessPolicy: 'open', allowedSenders: ['ou_owner', 'ou_member'], collaboratorSenders: ['ou_member'] },
  });
  store.channels.get(created.channel.id)!.config.ownerSenderId = 'ou_owner';
  const event = {
    platform: 'feishu' as const, channelId: created.channel.id, chatId: 'oc_test', threadKey: 'oc_test',
    chatType: 'group' as const, eventId: 'event', isMentioned: true, senderId: 'ou_member', text: 'private-prompt',
  };
  const result = {
    state: 'idle' as const, chatId: 'sa', assistantText: '', artifacts: [], mediaRequestIds: ['job'],
    approvals: [{ id: 'approval', title: 'quote', estimatedCredits: 999 }],
    mediaDebits: [
      { requestId: 'other', modality: 'video' as const, title: '其他作品' },
      { requestId: 'job', modality: 'image' as const, title: '春季市集海报' },
    ],
  };
  const sent: import('../../src/channels/types.ts').OutboundChannelMessage[] = [];
  const adapter: Pick<import('../../src/channels/types.ts').ChannelAdapter, 'sendMessage'> = {
    sendMessage: async (_, message) => { sent.push(message); return {}; },
  };
  await notifyFeishuUsage(deps, owner, { ...event, chatType: 'dm' }, result, adapter);
  await notifyFeishuUsage(deps, owner, event, { ...result, state: 'failed' }, adapter);
  await notifyFeishuUsage({ ...deps, readUsage: async () => new Map() }, owner, event, result, adapter);
  await notifyFeishuUsage({ ...deps, readUsage: async () => { throw new Error('offline'); } }, owner, event, result, adapter);
  assert.equal(sent.length, 0);
  await Promise.all([1, 2].map(() => notifyFeishuUsage(deps, owner, event, result, adapter)));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.chatId, 'ou_owner');
  assert.equal(sent[0]?.contextMeta?.receiveIdType, 'open_id');
  assert.match(sent[0]!.title!, /产品群/);
  assert.match(sent[0]!.text, /吴嘉玲用你的 Odi 生成了图片《春季市集海报》/);
  assert.doesNotMatch(sent[0]!.text, /其他作品|其他成员/);
  assert.match(sent[0]!.text, /123 积分.*[\s\S]*移出/);
  assert.doesNotMatch(JSON.stringify(sent), /999|private-prompt|https:|links|actions|oc_test|ou_member/);

  const { formatDirectTurnResult } = await import('../../src/channels/router-helpers.ts');
  const { handleChannelSlashCommand } = await import('../../src/channels/router-commands.ts');
  const { feishuAdapter } = await import('../../src/channels/adapters/feishu.ts');
  const waiting = { ...result, state: 'waiting' as const };
  await formatDirectTurnResult(deps, owner, event, waiting, false);
  deps.runner.getChat = async () => waiting;
  deps.runner.answerApproval = async () => ({
    ...result, mediaRequestIds: ['approved'], mediaDebits: [{ requestId: 'approved', modality: 'video' }],
  });
  let enqueued = 0;
  await handleChannelSlashCommand({
    deps: { ...deps, queueUsage: async () => { enqueued++; } },
    owner, channel: store.channels.get(created.channel.id)!, fetchImpl: deps.fetchImpl,
    cmd: 'approve', cmdArgs: 'approval', existingSession: null, dryRun: true, isCollaborator: false,
    event: { ...event, senderId: 'ou_owner', text: '/approve', interactionAction: {
      kind: 'approve', targetId: 'approval', sessionId: 'sa',
    } },
    adapter: { ...feishuAdapter, ...adapter },
  });
  assert.equal(enqueued, 0);
  assert.equal(sent.length, 1);
  await handleChannelSlashCommand({
    deps: { ...deps, readUsage: async () => new Map([['approved', '456']]) },
    owner, channel: store.channels.get(created.channel.id)!, fetchImpl: deps.fetchImpl,
    cmd: 'approve', cmdArgs: 'approval', existingSession: null, dryRun: false, isCollaborator: false,
    event: { ...event, senderId: 'ou_owner', text: '/approve', interactionAction: {
      kind: 'approve', targetId: 'approval', sessionId: 'sa',
    } },
    adapter: { ...feishuAdapter, ...adapter },
  });
  await new Promise(resolve => setImmediate(resolve));
  const approved = sent.find(msg => msg.chatId === 'ou_owner' && msg.text.includes('456'));
  assert.match(approved!.text, /吴嘉玲用你的 Odi 生成了视频/);
  await notifyFeishuUsage({
    ...deps, fetchImpl: async () => new Response(null, { status: 403 }),
    readUsage: async () => new Map([['restricted', '10']]),
  }, owner, event, { ...result, mediaRequestIds: ['restricted'] }, adapter);
  assert.match(sent.at(-1)!.text, /一位群成员/);
  assert.doesNotMatch(sent.at(-1)!.text, /ou_member|private-prompt|春季市集|其他作品/);

  const { deliverReceipt } = await import('../../src/channels/feishu-usage.ts');
  const queued: import('../../src/channels/feishu-usage.ts').ReceiptJob[] = [];
  await notifyFeishuUsage({ ...deps, queueUsage: async data => { queued.push(data); } }, owner,
    { ...event, senderId: 'ou_owner' }, { ...result, mediaTurnId: 'turn', mediaRequestIds: ['a', 'b', 'a'] });
  const job = queued[0]!;
  assert.deepEqual(job.ids, ['a', 'b']);
  assert.doesNotMatch(JSON.stringify(job), /private-prompt|999/);
  await assert.rejects(deliverReceipt({ ...deps, readUsage: async () => new Map([['a', '3']]) }, job, adapter));
  const settled = { ...deps, readUsage: async () => new Map([['a', '3'], ['b', '8']]) };
  const before = sent.length;
  await Promise.all([deliverReceipt(settled, job, adapter), deliverReceipt(settled, job, adapter)]);
  assert.equal(sent.length, before + 1);
  assert.match(sent.at(-1)!.text, /你用 Odi.*[\s\S]*11 积分/);
  const uncertain = { ...job, receiptId: 'lost-response' };
  await deliverReceipt(settled, uncertain, {
    sendMessage: async () => { throw new Error('response lost'); },
  });
  await deliverReceipt(settled, uncertain, adapter);
  store.channels.get(created.channel.id)!.config.ownerSenderId = 'ou_new';
  let reads = 0;
  await deliverReceipt({ ...deps, readUsage: async () => { reads++; return new Map(); } },
    { ...job, receiptId: 'changed' }, adapter);
  assert.equal(reads, 0);
  assert.equal(sent.length, before + 1);
});

test('Feishu credit errors do not expose workspace billing actions to group members', async () => {
  const { buildChannelErrorOutbound } = await import('../../src/channels/error-presenter.ts');
  for (const code of ['BILLING_INSUFFICIENT_CREDITS', 'BILLING_DAILY_LIMIT_EXCEEDED']) {
    const card = buildChannelErrorOutbound({
      platform: 'feishu', chatId: 'oc_group', isZh: true, code, chatType: 'group',
      workspaceName: 'private', publicOrigin: 'https://example.test',
    });
    assert.match(card.text, /Odi 拥有者/);
    assert.equal(card.links, undefined);
    assert.doesNotMatch(JSON.stringify(card), /private|https:/);
  }
});

test('A later message never inherits the previous media request IDs', async () => {
  const { mapChatToTurnResult } = await import('../../src/channels/cloud-bridge-turn.ts');
  const chat = {
    id: 'sa', state: 'idle', artifacts: [], approvals: [],
    messages: [{ id: 'first', role: 'user', text: 'Generate', createdAt: 1 }],
    lastTurnMediaRequests: { messageId: 'first', ids: ['remote'],
      references: [{ requestId: 'remote', modality: 'image', artifactId: 'work' }] },
  } as unknown as import('../../shared/super-agent.ts').SuperAgentChat;
  chat.artifacts = [{ id: 'work', title: 'Poster' }, { id: 'later', title: 'Other' }] as typeof chat.artifacts;
  assert.equal(mapChatToTurnResult(chat).mediaDebits?.[0]?.title, 'Poster');
  assert.deepEqual(mapChatToTurnResult(chat).mediaRequestIds, ['remote']);
  chat.messages.push({ id: 'next', role: 'user', text: 'Hi', createdAt: 2 });
  assert.equal(mapChatToTurnResult(chat).mediaRequestIds, undefined);
});

test('Feishu keeps full image IDs and reconciles both AMR video routes across usage pages', async () => {
  const { completedMediaRequests, resolveLocalGatewayJobPatch } = await import('../../gateway/cloud/pilot/live-media-coordinator.ts');
  const { createUsageReader } = await import('../../src/channels/feishu-usage.ts');
  const first = 'a4090312-7443-407a-8047-e8718e5a2195';
  const second = 'a4090312-7443-707a-8047-e8718e5a2196';
  const job = {
    id: 'local', provider: 'opendesign', modality: 'video', title: '', startedAt: 1, updatedAt: 2, state: 'completed',
  } as const;
  const local = resolveLocalGatewayJobPatch({
    active: { chat: {}, watchedGatewayJobIds: new Set(['local']) },
    updated: {
      id: 'local', modality: 'image', state: 'completed', model: { provider: 'opendesign' },
      remoteId: 'mit_image', idempotencyKey: 'not-a-billing-id', phase: 'done',
    } as import('../../shared/gateway.ts').GenerationJob,
    inferModality: () => 'image', sanitizeError: () => undefined,
  });
  assert.equal(local?.patch.remoteTaskId, 'mit_image');
  const references = completedMediaRequests([
    { ...job, modality: 'image', remoteTaskId: local?.patch.remoteTaskId, artifactId: 'poster' },
    { ...job, remoteTaskId: 'mvt_' + first },
    { ...job, remoteTaskId: 'vwt_' + first },
    { ...job, remoteTaskId: 'vwt_' + second },
    { ...job, remoteTaskId: 'mvt_bad' },
    { ...job, remoteTaskId: 'ignored', superseded: true },
    { ...job, remoteTaskId: 'failed', state: 'failed' },
    { ...job, provider: 'other', remoteTaskId: 'foreign' },
  ]);
  assert.equal(references[0]?.artifactId, 'poster');
  assert.equal(references[1]?.modality, 'video');
  const ids = references.map(item => item.requestId);
  assert.deepEqual(ids, ['mit_image', first, second]);
  let conflict = false;
  const cursors: Array<string | null> = [];
  const debit = {
    type: 'model_usage', usageType: 'payg', balanceImpact: 'debit', amountUsd: '-0.0008',
    chargeCredits: '8', actorMemberId: 'member', settlementWaived: false,
  };
  const read = createUsageReader({
    apiUrl: 'https://api.example.test', internalToken: 'fake',
    resolveIdentity: async () => ({
      appUserId: 'user', externalWorkspaceId: 'ws', amrWorkspaceMemberId: 'member',
    } as import('../../src/channels/cloud-runtime-helpers.ts').ResolvedOwnerAmrIdentity),
    fetchImpl: async url => {
      const params = new URL(String(url)).searchParams;
      const cursor = params.get('cursor');
      cursors.push(cursor);
      assert.equal(params.get('actorMemberId'), 'member');
      const entries = cursor
        ? [{ ...debit, id: 'workspace-usage:' + first }, { ...debit, id: second }]
        : [{ ...debit, id: 'mit_image' }, { ...debit, id: 'video_task_charge:provider:' + first }];
      if (conflict && cursor) entries.push({ ...debit, id: 'mit_image', settlementWaived: true });
      return Response.json({ workspaceId: 'ws', entries, nextCursor: cursor ? undefined : 'next+page' });
    },
  });
  const owner = { workspaceId: 'local', ownerId: 'creator' };
  assert.deepEqual([...await read(owner, ids)], ids.map(id => [id, '8']));
  assert.deepEqual(cursors, [null, 'next+page']);
  assert.equal((await read(owner, ['missing'])).size, 0);
  assert.equal(cursors.length, 4);
  conflict = true;
  assert.equal((await read(owner, ['mit_image'])).size, 0);
});

test('Feishu billing alerts mention a verified owner or DM them once per group and reason for 30 minutes', async t => {
  const { prepareFeishuBillingAlert } = await import('../../src/channels/feishu-usage.ts');
  const { buildChannelErrorOutbound } = await import('../../src/channels/error-presenter.ts');
  const { buildFeishuCardPayload } = await import('../../src/channels/adapters/feishu.ts');
  const { formatDirectTurnResult } = await import('../../src/channels/router-helpers.ts');
  const store = makeMemoryStore();
  const coordinator = createLocalChannelCoordinator();
  const owner = { workspaceId: 'ws', ownerId: 'creator' };
  const deps = {
    store, coordinator, runner: makeStubRunner(), publicOrigin: 'https://studio.example.test',
    fetchImpl: async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'mock' });
      if (path.includes('/oc_denied/')) return new Response(null, { status: 403 });
      if (!path.includes('/members?')) return Response.json({ code: 0, data: { name: '产品群' } });
      if (path.includes('/oc_present/')) {
        return Response.json({ code: 0, data: path.includes('page_token=')
          ? { items: [{ member_id: 'ou_owner' }] }
          : { items: [{ member_id: 'ou_guest' }], has_more: true, page_token: 'next' } });
      }
      return Response.json({ code: 0, data: { items: [] } });
    },
  };
  const service = createChannelService({ ...deps, router: createChannelRouter(deps) });
  const created = await service.create(owner, {
    platform: 'feishu', credentials: { appId: 'cli_alert', appSecret: 'mock' },
    config: { accessPolicy: 'open', allowedSenders: ['ou_owner', 'ou_guest'], collaboratorSenders: ['ou_guest'] },
  });
  store.channels.get(created.channel.id)!.config.ownerSenderId = 'ou_owner';
  const event = {
    platform: 'feishu' as const, channelId: created.channel.id, chatId: 'oc_present', threadKey: 'thread',
    chatType: 'group' as const, eventId: 'e', isMentioned: true, senderId: 'ou_guest', text: '做海报',
  };
  const low = 'BILLING_INSUFFICIENT_CREDITS';
  const daily = 'BILLING_DAILY_LIMIT_EXCEEDED';
  const sent: import('../../src/channels/types.ts').OutboundChannelMessage[] = [];
  let broken = false;
  const adapter: Pick<import('../../src/channels/types.ts').ChannelAdapter, 'sendMessage'> = {
    sendMessage: async (_, message) => {
      if (broken) throw new Error('DM blocked');
      sent.push(message);
      return {};
    },
  };
  const alert = async (chatId: string, code = low, senderId = 'ou_guest') => {
    const card = buildChannelErrorOutbound({ platform: 'feishu', chatType: 'group', chatId, code, isZh: true });
    await prepareFeishuBillingAlert(deps, owner, { ...event, senderId, chatId }, card, adapter);
    const json = JSON.stringify(buildFeishuCardPayload(card));
    assert.doesNotMatch(json, /指南|https:|BILLING_|充值|工作区/);
    return json;
  };
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const concurrent = await Promise.all([alert('oc_present'), alert('oc_present')]);
  assert.equal(concurrent.filter(body => body.includes('<at id=ou_owner>')).length, 1);
  for (const body of concurrent) assert.match(body, /<at id=ou_guest>.*当前积分不足/);
  assert.match(await alert('oc_present', daily), /<at id=ou_owner>.*调整使用额度/);
  assert.equal(sent.length, 0);
  t.mock.timers.tick(1_799_999);
  assert.doesNotMatch(await alert('oc_present', low, 'ou_other'), /ou_owner/);
  t.mock.timers.tick(1);
  assert.match(await alert('oc_present'), /<at id=ou_owner>.*补充积分/);
  assert.doesNotMatch(await alert('oc_absent'), /ou_owner/);
  assert.doesNotMatch(await alert('oc_absent'), /ou_owner/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.chatId, 'ou_owner');
  assert.equal(sent[0]?.contextMeta?.receiveIdType, 'open_id');
  assert.match(sent[0]!.title!, /产品群/);
  assert.doesNotMatch(await alert('oc_denied', daily), /ou_owner/);
  assert.match(sent[1]!.text, /调整使用额度/);
  broken = true;
  assert.match(await alert('oc_failed'), /联系 Odi 拥有者/);
  broken = false;
  await alert('oc_failed');
  assert.equal(sent.length, 3);
  assert.equal((await alert('oc_present', low, 'ou_owner')).match(/<at id=ou_owner>/g)?.length, 1);
  const result = { chatId: 'task', state: 'failed' as const, assistantText: '', error: daily, artifacts: [], approvals: [] };
  await formatDirectTurnResult(deps, owner, event, result, true);
  const failure = await formatDirectTurnResult(deps, owner, event, result, false);
  assert.match(JSON.stringify(buildFeishuCardPayload(failure)), /<at id=ou_owner>.*调整使用额度/);
});

test('Open Feishu receipts and quota alerts require verified ownership across membership edits and dispatch', async () => {
  const { notifyFeishuUsage, deliverReceipt, prepareFeishuBillingAlert, createUsageReader } = await import('../../src/channels/feishu-usage.ts');
  const store = makeMemoryStore();
  const owner = { workspaceId: 'ws', ownerId: 'creator' };
  const jobs: import('../../src/channels/feishu-usage.ts').ReceiptJob[] = [];
  const sent: string[] = [];
  const adapter = { sendMessage: async (_: unknown, message: { chatId: string }) => { sent.push(message.chatId); return {}; } };
  const deps = {
    store, runner: makeStubRunner(), coordinator: createLocalChannelCoordinator(), publicOrigin: 'https://studio.example.test',
    queueUsage: async (job: typeof jobs[number]) => { jobs.push(job); },
    readUsage: async () => new Map([['media', '42']]),
    fetchImpl: async () => new Response(null, { status: 403 }),
  };
  const service = createChannelService({ ...deps, router: createChannelRouter(deps) });
  const { channel: { id } } = await service.create(owner, {
    platform: 'feishu', credentials: { appId: 'cli_legacy_receipt', appSecret: 'mock' },
  });
  const event = { channelId: id, chatId: 'oc_demo', threadKey: 'oc_demo', senderId: 'ou_guest',
    chatType: 'group' as const, platform: 'feishu' as const, isMentioned: true, eventId: 'e', text: 'test' };
  const result = { state: 'idle' as const, chatId: 'chat', assistantText: '', artifacts: [], approvals: [], mediaRequestIds: ['media'] };
  for (const bound of [undefined, null, 'ou_owner']) {
    const config = store.channels.get(id)!.config;
    config.allowedSenders = [];
    if (bound === undefined) delete config.ownerSenderId;
    else config.ownerSenderId = bound;
    await service.update(owner, id, { config: { allowedSenders: ['ou_member'] } });
    await notifyFeishuUsage(deps, owner, event, result, adapter);
    const card = { chatId: event.chatId, text: '', contextMeta: { errorCode: 'BILLING_INSUFFICIENT_CREDITS' } };
    await prepareFeishuBillingAlert(deps, owner, event, card, adapter);
    assert.equal(jobs.length, bound ? 1 : 0);
    assert.deepEqual(sent, bound ? ['ou_owner'] : []);
    assert.doesNotMatch(JSON.stringify(card), /ou_member/);
  }
  const job = jobs[0]!;
  assert.equal(job.recipient, 'ou_owner');
  for (const status of [401, 403]) {
    let calls = 0;
    const readUsage = createUsageReader({
      apiUrl: 'https://amr.example.test', internalToken: 'mock',
      resolveIdentity: async () => ({ appUserId: 'user', externalWorkspaceId: 'workspace', amrWorkspaceMemberId: 'member' } as import('../../src/channels/cloud-runtime-helpers.ts').ResolvedOwnerAmrIdentity),
      fetchImpl: async () => { calls++; return new Response(null, { status }); },
    });
    await assert.rejects(deliverReceipt({ ...deps, readUsage }, job, adapter), { name: 'UnrecoverableError' });
    assert.equal(calls, 1);
    assert.equal(sent.length, 1);
  }
  await deliverReceipt(deps, job, adapter);
  assert.deepEqual(sent, ['ou_owner', 'ou_owner']);
  const config = store.channels.get(id)!.config;
  await deliverReceipt({ ...deps, readUsage: async () => {
    config.ownerSenderId = 'ou_new';
    return deps.readUsage();
  } }, { ...job, receiptId: 'stale' }, adapter);
  assert.equal(sent.length, 2);
  config.ownerSenderId = 'ou_owner';
  config.ownerBindingId = 'replacement';
  await deliverReceipt(deps, { ...job, receiptId: 'rebound' }, adapter);
  assert.equal(sent.length, 2);
});

test('Private receipt rechecks the binding inside the Feishu 429 retry loop', async () => {
  const { deliverReceipt } = await import('../../src/channels/feishu-usage.ts');
  for (const phase of ['replace', 'same-account', 'unchanged']) {
    const store = makeMemoryStore();
    const owner = { workspaceId: 'ws', ownerId: 'creator' };
    const deps = { store, runner: makeStubRunner(), coordinator: createLocalChannelCoordinator(), publicOrigin: 'https://studio.example.test' };
    const service = createChannelService({ ...deps, router: createChannelRouter(deps) });
    const { channel: { id } } = await service.create(owner, {
      platform: 'feishu', credentials: { appId: 'cli_429_' + phase, appSecret: 'mock' },
    });
    const channel = store.channels.get(id)!;
    channel.config.ownerSenderId = 'ou_A';
    channel.config.ownerBindingId = 'v1';
    let posts = 0, success = 0;
    await deliverReceipt({ ...deps, readUsage: async () => new Map([['media', '42']]),
      fetchImpl: async url => {
        if (String(url).includes('/messages?')) {
          posts++;
          if (posts === 1) {
            if (phase !== 'unchanged') setTimeout(() => {
              channel.config.ownerSenderId = phase === 'replace' ? 'ou_B' : 'ou_A';
              channel.config.ownerBindingId = 'v2';
            }, 1);
            return new Response(null, { status: 429, headers: { 'retry-after': '0.02' } });
          }
          success++;
        }
        return Response.json({ code: 0, tenant_access_token: 'mock', data: { message_id: 'om_result' } });
      },
    }, { owner, channelId: id, botKey: channel.botUniqueKey, recipient: 'ou_A', senderId: 'ou_A', chatId: 'oc_group',
      bindingId: 'v1', ids: ['media'], receiptId: phase });
    assert.equal(posts, phase === 'unchanged' ? 2 : 1, phase);
    assert.equal(success, phase === 'unchanged' ? 1 : 0, phase);
  }
});
