import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkChannelText, normalizeChannelConfig } from '../shared/channels.ts';
import type { ManagedSessionDetail } from '../shared/personal-agent.ts';
import { buildDiscordMessagePayload } from '../src/channels/adapters/discord.ts';
import { buildFeishuCardPayload } from '../src/channels/adapters/feishu-cards.ts';
import { getChannelAdapter } from '../src/channels/adapters/index.ts';
import { buildSlackBlocks } from '../src/channels/adapters/slack.ts';
import {
  createPinnedDnsLookup,
  downloadInboundAttachment,
  isPrivateAddress,
} from '../src/channels/attachment-downloader.ts';
import {
  channelPilotSessionKey,
  createOwnerAmrIdentityResolver,
  createOwnerPilotSession,
  createPgChannelActorAuthorizer,
  parseChannelPilotSessionKey,
} from '../src/channels/cloud-runtime-helpers.ts';
import { createPilotAuthorization } from '../gateway/cloud/pilot/authorization.ts';
import { AmrPilotAuthClient } from '../src/auth/amr-pilot-auth.ts';
import { buildChannelCredentialAad, ChannelCredentialCipher, fetchWithRetryAfter } from '../src/channels/crypto.ts';
import { createChannelGatewayManager } from '../src/channels/gateway-manager.ts';
import {
  buildPersonalAgentOutboundMessage,
  type ChannelRouterDeps,
} from '../src/channels/router-helpers.ts';
import { createChannelRouter } from '../src/channels/router.ts';
import { createChannelService } from '../src/channels/service.ts';
import {
  createLocalChannelCoordinator,
  createRedisChannelRateLimiter,
  createRedisChannelSessionConcurrency,
  type ChannelRedisLike,
} from '../src/channels/stores/redis-coord.ts';
import type {
  ActiveChannelTransport,
  ChannelPairingRecord,
  ChannelSessionRecord,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  InboundChannelEvent,
} from '../src/channels/types.ts';
import { createMemoryPersonalAgentStore } from '../src/personal-agent/memory-store.ts';
import { createPersonalAgentRuntime } from '../src/personal-agent/runtime.ts';
import type { PersonalAgentSessionsPort } from '../src/personal-agent/types.ts';

function makeTestChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  return {
    id: 'ch-test-1',
    workspaceId: 'ws-test-1',
    ownerId: 'owner-1',
    platform: 'feishu',
    name: 'Test Feishu Channel',
    enabled: true,
    transport: 'feishu_ws',
    status: 'connected',
    lastError: null,
    lastConnectedAt: now,
    lastEventAt: null,
    botIdentity: { botId: 'bot-1', botName: 'TestBot' },
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner-sender'],
    }),
    credentials: { appId: 'cli_test', appSecret: ['test', 'secret', 'val'].join('_') },
    webhookSecretHash: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMemoryChannelStore(channels: DecryptedChannel[] = []): ChannelStorePort {
  const map = new Map<string, DecryptedChannel>(channels.map((c) => [c.id, c]));
  const sessions = new Map<string, ChannelSessionRecord>();
  const pairings = new Map<string, ChannelPairingRecord>();
  let channelSeq = 0;
  let pairingSeq = 0;
  return {
    listByOwner: async (owner) => [...map.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const c = map.get(id);
      return c && c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId ? c : null;
    },
    getByIdPublic: async (id) => map.get(id) ?? null,
    listEnabledPersistent: async () => [...map.values()].filter((c) => c.enabled),
    create: async (input) => {
      channelSeq += 1;
      const ch = makeTestChannel({ ...input, id: `ch-mem-${channelSeq}` });
      map.set(ch.id, ch);
      return ch;
    },
    update: async (_owner, id, patch) => {
      const prev = map.get(id);
      if (!prev) return null;
      const next: DecryptedChannel = {
        ...prev,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.config !== undefined ? { config: patch.config } : {}),
      };
      map.set(id, next);
      return next;
    },
    updateRuntimeState: async (id, patch) => {
      const prev = map.get(id);
      if (!prev) return;
      map.set(id, {
        ...prev,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
      });
    },
    delete: async (_owner, id) => map.delete(id),
    getSession: async (channelId, threadKey) => sessions.get(`${channelId}:${threadKey}`) ?? null,
    upsertSession: async (input) => {
      const now = new Date().toISOString();
      const rec: ChannelSessionRecord = {
        id: `${input.channelId}:${input.externalThreadKey}`,
        channelId: input.channelId,
        externalThreadKey: input.externalThreadKey,
        externalChatId: input.externalChatId,
        externalSenderId: input.externalSenderId,
        externalSenderName: input.externalSenderName ?? null,
        superAgentChatId: input.superAgentChatId,
        contextMeta: input.contextMeta ?? null,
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
    listPairings: async (channelId) => [...pairings.values()].filter((p) => p.channelId === channelId),
    findPendingPairingBySender: async (channelId, senderId) => (
      [...pairings.values()].find(
        (p) => p.channelId === channelId && p.externalSenderId === senderId && p.status === 'pending',
      ) ?? null
    ),
    findPairingByCode: async (channelId, code) => (
      [...pairings.values()].find((p) => p.channelId === channelId && p.code === code) ?? null
    ),
    findPairingById: async (channelId, pairingId) => {
      const pairing = pairings.get(pairingId);
      return pairing && pairing.channelId === channelId ? pairing : null;
    },
    createPairing: async (input) => {
      pairingSeq += 1;
      const pairing: ChannelPairingRecord = {
        id: `pair-${pairingSeq}`,
        channelId: input.channelId,
        kind: input.kind,
        code: input.code,
        externalSenderId: input.externalSenderId ?? null,
        externalSenderName: input.externalSenderName ?? null,
        role: input.role ?? 'collaborator',
        status: 'pending',
        expiresAt: input.expiresAt,
        createdAt: new Date().toISOString(),
      };
      pairings.set(pairing.id, pairing);
      return pairing;
    },
    updatePairingStatus: async (channelId, pairingId, status) => {
      const prev = pairings.get(pairingId);
      if (!prev || prev.channelId !== channelId) return null;
      const next: ChannelPairingRecord = { ...prev, status };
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

function makeStubRunner(onRunTurn?: () => void): ChannelSuperAgentRunner {
  return {
    runTurn: async () => {
      onRunTurn?.();
      return { chatId: 'sa-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] };
    },
    stopTurn: async () => {},
    answerApproval: async () => ({ chatId: 'sa-1', state: 'idle', assistantText: 'approved', artifacts: [], approvals: [] }),
    getChat: async () => null,
  };
}

function createFakeChannelRedis(): ChannelRedisLike & {
  incr: (key: string) => Promise<number>;
  pexpire: (key: string, ms: number) => Promise<number>;
} {
  const strings = new Map<string, string>();
  return {
    set: async (key, value, ...args) => {
      const hasNx = args.includes('NX');
      if (hasNx && strings.has(key)) return null;
      strings.set(key, value);
      return 'OK';
    },
    get: async (key) => strings.get(key) ?? null,
    del: async (...keys) => {
      let deleted = 0;
      for (const k of keys) {
        if (strings.delete(k)) deleted += 1;
      }
      return deleted;
    },
    incr: async (key) => {
      const next = Number(strings.get(key) ?? '0') + 1;
      strings.set(key, String(next));
      return next;
    },
    pexpire: async () => 1,
    eval: async (script, _numkeys, ...args) => {
      const key = String(args[0]);
      if (script.includes('INCR')) {
        const limit = Number(args[1]);
        const current = Number(strings.get(key) ?? '0');
        if (current >= limit) return 0;
        const nextVal = current + 1;
        strings.set(key, String(nextVal));
        return nextVal;
      }
      if (script.includes('DECR')) {
        const current = Number(strings.get(key) ?? '0');
        if (current <= 1) {
          strings.delete(key);
          return 0;
        }
        const nextVal = current - 1;
        strings.set(key, String(nextVal));
        return nextVal;
      }
      return 0;
    },
  };
}

test('channel text chunks respect platform limits', () => {
  const chunks = chunkChannelText('a'.repeat(4300), 2000);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((chunk) => chunk.length <= 2000));
});

test('credential envelopes are versioned and bound to their owner scope', () => {
  const cipher = new ChannelCredentialCipher({
    AUTH_MODE: 'oidc',
    ALLOW_INSECURE_DEV_AUTH: false,
    NODE_ENV: 'production',
    CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'x'.repeat(32),
  });
  assert.deepEqual(buildChannelCredentialAad('w', 'o', 'c'), ['channel', '1', 'w', 'o', 'c']);
  const scope = { workspaceId: 'w', ownerId: 'o', channelId: 'c' };
  const sealed = cipher.seal(scope, { botToken: 'secret' });
  assert.equal(sealed.keyVersion, 1);
  assert.equal(cipher.open(scope, sealed).botToken, 'secret');
  assert.throws(() => cipher.open({ ...scope, ownerId: 'other' }, sealed));
});

test('attachment downloader blocks private DNS, compressed IPv4-mapped IPv6, NAT64, redirects and oversized streams', async () => {
  assert.equal(isPrivateAddress('169.254.169.254'), true);
  assert.equal(isPrivateAddress('100.64.0.1'), true);
  // Compressed hex IPv4-mapped IPv6 literals and full expanded forms
  assert.equal(isPrivateAddress('::ffff:7f00:1'), true);
  assert.equal(isPrivateAddress('::ffff:a9fe:a9fe'), true);
  assert.equal(isPrivateAddress('0:0:0:0:0:ffff:0a00:0001'), true);
  assert.equal(isPrivateAddress('::ffff:6440:0001'), true);
  assert.equal(isPrivateAddress('::ffff:127.0.0.1'), true);
  // NAT64, ULA, link-local, multicast
  assert.equal(isPrivateAddress('64:ff9b::7f00:1'), true);
  assert.equal(isPrivateAddress('64:ff9b:1::1'), true);
  assert.equal(isPrivateAddress('fc00::1'), true);
  assert.equal(isPrivateAddress('fe80::1'), true);
  assert.equal(isPrivateAddress('ff02::1'), true);
  // Public addresses stay allowed
  assert.equal(isPrivateAddress('93.184.216.34'), false);
  assert.equal(isPrivateAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
  assert.equal(isPrivateAddress('::ffff:5db8:d822'), false);

  await assert.rejects(
    () => downloadInboundAttachment('https://[::ffff:7f00:1]/secret'),
    /private address/,
  );
  await assert.rejects(
    () => downloadInboundAttachment('https://[::ffff:a9fe:a9fe]/latest/meta-data'),
    /private address/,
  );
  await assert.rejects(
    () => downloadInboundAttachment('https://example.test/a', { dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }] }),
    /private address/,
  );
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(16));
      controller.close();
    },
  });
  await assert.rejects(() => downloadInboundAttachment('https://example.test/a', {
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    maxBytes: 8,
    allowUnpinnedFetch: true,
    fetchImpl: async () => new Response(body, { status: 200 }),
  }));
});

test('attachment downloader pins validated DNS addresses at connect time and blocks DNS rebinding', async () => {
  // createPinnedDnsLookup returns strictly the validated IP and refuses mismatched hosts or private IPs
  assert.throws(
    () => createPinnedDnsLookup('files.example.test', [{ address: '::ffff:7f00:1', family: 6 }]),
    /private address/,
  );
  const pinnedLookup = createPinnedDnsLookup('files.example.test', [
    { address: '93.184.216.34', family: 4 },
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
  ]);
  const singleResult = await new Promise<{ address: string; family: number }>((resolve, reject) => {
    pinnedLookup('files.example.test', { family: 4 }, (err, address, family) => {
      if (err) reject(err);
      else resolve({ address: String(address), family });
    });
  });
  assert.deepEqual(singleResult, { address: '93.184.216.34', family: 4 });

  const allResult = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    pinnedLookup('files.example.test', { all: true }, (err, addresses) => {
      if (err) reject(err);
      else resolve(addresses as Array<{ address: string; family: number }>);
    });
  });
  assert.equal(allResult.length, 2);
  assert.equal(allResult[0]!.address, '93.184.216.34');

  await assert.rejects(
    () => new Promise<void>((resolve, reject) => {
      pinnedLookup('evil.example.test', {}, (err) => (err ? reject(err) : resolve()));
    }),
    /host mismatch blocked/,
  );

  // TOCTOU rebinding under explicitly opted-in unpinned test fetchImpl (1st lookup public, 2nd lookup loopback -> rejected)
  let rebindCalls = 0;
  await assert.rejects(
    () => downloadInboundAttachment('https://rebind.example.test/file.bin', {
      dnsLookup: async () => {
        rebindCalls += 1;
        return rebindCalls === 1
          ? [{ address: '93.184.216.34', family: 4 }]
          : [{ address: '127.0.0.1', family: 4 }];
      },
      allowUnpinnedFetch: true,
      fetchImpl: async () => new Response('should-not-connect', { status: 200 }),
    }),
    /private address/,
  );
  assert.equal(rebindCalls, 2);

  // Passing fetchImpl WITHOUT allowUnpinnedFetch must NOT bypass pinned undici dispatcher
  let unbypassedCalls = 0;
  let unbypassedFetchInvoked = false;
  await assert.rejects(
    () => downloadInboundAttachment('https://no-bypass.example.test:1/file.bin', {
      timeoutMs: 120,
      dnsLookup: async () => {
        unbypassedCalls += 1;
        return [{ address: '93.184.216.34', family: 4 }];
      },
      fetchImpl: async () => {
        unbypassedFetchInvoked = true;
        return new Response('bypassed', { status: 200 });
      },
    }),
  );
  assert.equal(unbypassedFetchInvoked, false, 'fetchImpl must not bypass pinned undici dispatcher by default');
  assert.equal(unbypassedCalls, 1, 'Pinned undici path must resolve hostname strictly once even when fetchImpl is passed');

  // Real undici pinned Agent path invokes dnsLookup strictly ONCE (no second connect-time DNS re-query)
  let pinnedCalls = 0;
  await assert.rejects(() => downloadInboundAttachment('https://rebind-pinned.example.test:1/file.bin', {
    timeoutMs: 120,
    dnsLookup: async () => {
      pinnedCalls += 1;
      return pinnedCalls === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    },
  }));
  assert.equal(pinnedCalls, 1, 'Pinned undici transport must resolve DNS once and reuse the pinned IP');
});

test('router inbound attachment download resolves hostname strictly once and never passes deps.fetchImpl', async () => {
  let dnsLookups = 0;
  const fetchUrls: string[] = [];
  const channel: DecryptedChannel = {
    id: 'ch-pin-router',
    workspaceId: 'ws-pin',
    ownerId: 'owner-pin',
    platform: 'discord',
    name: 'Pinned Router Bot',
    enabled: true,
    transport: 'discord_gateway',
    config: normalizeChannelConfig('discord', { accessPolicy: 'open', groupRequireMention: false }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'enc',
    credentials: { botToken: 'tok_pin_test' },
    webhookSecretHash: null,
    botIdentity: { botId: 'bot-pin', botName: 'PinBot' },
    status: 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const routerDeps: ChannelRouterDeps = {
    store: {
      getSession: async () => null,
      upsertSession: async (input) => ({
        id: 'sess-pin-1',
        ...input,
        externalSenderName: input.externalSenderName ?? null,
        contextMeta: input.contextMeta ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      recordMessage: async (input) => ({
        id: 'msg-pin-1',
        ...input,
        externalEventId: input.externalEventId ?? null,
        externalSenderId: input.externalSenderId ?? null,
        superAgentChatId: input.superAgentChatId ?? null,
        error: input.error ?? null,
        createdAt: new Date().toISOString(),
      }),
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => ({
        chatId: 'sa-pin-1',
        state: 'idle',
        assistantText: 'Processed',
        artifacts: [],
        approvals: [],
      }),
      stopTurn: async () => {},
      answerApproval: async (_o, chatId) => ({ chatId, state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
      getChat: async () => null,
      uploadAttachment: async (_o, input) => ({
        id: 'att-pin-1',
        kind: 'image',
        title: input.filename,
        mimeType: input.mimeType,
      }),
    },
    publicOrigin: 'https://studio.example.test',
    previewOrigin: 'https://preview.example.test',
    dnsLookup: async () => {
      dnsLookups += 1;
      return [{ address: '93.184.216.34', family: 4 }];
    },
    fetchImpl: (async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchUrls.push(url);
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
  };
  const router = createChannelRouter(routerDeps);
  await router.handleInbound(
    channel,
    {
      channelId: channel.id,
      platform: 'discord',
      eventId: 'evt-pin-1',
      chatId: 'dm-pin-1',
      threadKey: 'dm-pin-1',
      senderId: 'user-pin-1',
      chatType: 'dm',
      isMentioned: true,
      text: 'Inspect attachment',
      attachments: [
        {
          filename: 'diagram.png',
          mimeType: 'image/png',
          url: 'https://cdn-attach.example.test:1/diagram.png',
        },
      ],
    },
    {
      adapter: {
        platform: 'discord',
        testConnection: async () => ({ ok: true }),
        sendMessage: async () => ({ messageId: 'm-1' }),
      },
    },
  );
  assert.equal(dnsLookups, 1, 'Router inbound attachment download must resolve hostname strictly once');
  assert.equal(
    fetchUrls.some((u) => u.includes('cdn-attach.example.test')),
    false,
    `Router must never route attachment URL through deps.fetchImpl, saw: ${JSON.stringify(fetchUrls)}`,
  );

  // Also verify Odi outbound replies include direct ${publicOrigin}/odi link and resolve /design-preview/ via previewOrigin
  const odiMsg = await buildPersonalAgentOutboundMessage({
    deps: routerDeps,
    owner: { workspaceId: 'ws-pin', ownerId: 'owner-pin' },
    channel,
    event: {
      channelId: channel.id,
      platform: 'feishu',
      eventId: 'evt-odi-link',
      chatId: 'oc-odi',
      threadKey: 'oc-odi',
      senderId: 'ou-odi',
      chatType: 'dm',
      isMentioned: true,
      text: 'Here is my design preview',
    },
    dryRun: false,
    paRes: {
      text: 'Preview ready',
      links: [{ label: 'Preview', url: '/design-preview/proj-1/index.html' }],
      actions: [],
    },
  });
  assert.ok(
    odiMsg.links?.some((l) => l.url === 'https://studio.example.test/odi'),
    `Expected ${JSON.stringify(odiMsg.links)} to contain https://studio.example.test/odi`,
  );
  assert.ok(
    odiMsg.links?.some((l) => l.url === 'https://preview.example.test/design-preview/proj-1/index.html'),
    `Expected preview link to use previewOrigin, got: ${JSON.stringify(odiMsg.links)}`,
  );
});

test('429 Retry-After is retried with a bounded delay', async () => {
  let attempts = 0;
  const response = await fetchWithRetryAfter(async () => {
    attempts += 1;
    return attempts === 1 ? new Response('{}', { status: 429, headers: { 'retry-after': '0' } }) : new Response('{}', { status: 200 });
  }, 'https://example.test', undefined, { maxRetries: 1, maxDelayMs: 1 });
  assert.equal(response.status, 200);
  assert.equal(attempts, 2);
});

test('createPgChannelActorAuthorizer and router block demoted viewers and read-only workspaces before Odi or direct turns', async () => {
  const viewerAuthorizer = createPgChannelActorAuthorizer({
    authStore: {
      findMembership: async () => ({
        role: 'viewer',
        user: { id: 'u-viewer', oidcSub: 'oidc:u-viewer' },
        workspace: { id: 'ws-1', externalWorkspaceId: 'ext-ws-1' },
      }) as never,
    },
    authMode: 'oidc',
  });
  const readOnlyAuthorizer = createPgChannelActorAuthorizer({
    authStore: {
      findMembership: async () => ({
        role: 'editor',
        user: { id: 'u-editor', oidcSub: 'oidc:u-editor' },
        workspace: { id: 'ws-1', externalWorkspaceId: 'ext-ws-1' },
      }) as never,
    },
    authMode: 'oidc',
    amrIdentity: {
      lookupIdentity: async () => ({
        kind: 'ok',
        data: {
          workspace: {
            role: 'editor',
            effectiveWriteAccess: 'read_only',
          },
        },
      }) as never,
    },
  });
  const nonMemberAuthorizer = createPgChannelActorAuthorizer({
    authStore: { findMembership: async () => null },
    authMode: 'oidc',
  });

  const dummyEvent: InboundChannelEvent = {
    channelId: 'ch-test-1',
    platform: 'feishu',
    eventId: 'ev-auth-1',
    chatId: 'oc-dm-1',
    threadKey: 'oc-dm-1',
    senderId: 'owner-sender',
    chatType: 'dm',
    isMentioned: true,
    text: 'Build me a game',
  };

  assert.equal((await viewerAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-viewer' }, dummyEvent, 'write')).allowed, false);
  assert.equal((await viewerAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-viewer' }, dummyEvent, 'deploy_write')).allowed, false);
  assert.equal((await viewerAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-viewer' }, dummyEvent, 'read')).allowed, true);
  assert.equal((await readOnlyAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-editor' }, dummyEvent, 'write')).allowed, false);
  assert.equal((await readOnlyAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-editor' }, dummyEvent, 'read')).allowed, true);
  assert.equal((await nonMemberAuthorizer({ workspaceId: 'ws-1', ownerId: 'u-none' }, dummyEvent, 'read')).allowed, false);

  let directRuns = 0;
  let odiRuns = 0;
  const channel = makeTestChannel({ workspaceId: 'ws-1', ownerId: 'u-viewer' });
  const router = createChannelRouter({
    store: makeMemoryChannelStore([channel]),
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(() => { directRuns += 1; }),
    personalAgent: {
      handleChannelTurn: async () => {
        odiRuns += 1;
        return { text: 'should not run' };
      },
    },
    authorizeActor: viewerAuthorizer,
    publicOrigin: 'https://cloud.example.test',
  });

  // Personal Agent DM path blocked for viewer
  const dmRes = await router.handleInbound(channel, dummyEvent, { dryRun: true });
  assert.equal(dmRes.handled, false);
  assert.equal(dmRes.ignoredReason, 'forbidden');

  // Direct group turn blocked for viewer
  const groupRes = await router.handleInbound(channel, {
    ...dummyEvent,
    eventId: 'ev-auth-2',
    chatType: 'group',
    chatId: 'oc-group-1',
    threadKey: 'oc-group-1',
  }, { dryRun: true });
  assert.equal(groupRes.handled, false);
  assert.equal(groupRes.ignoredReason, 'forbidden');

  // Interactive approve button blocked for viewer
  const approveRes = await router.handleInbound(channel, {
    ...dummyEvent,
    eventId: 'ev-auth-3',
    text: '/approve',
    interactionAction: { kind: 'approve', targetId: 'ap-1', sessionId: 'sess-1' },
  }, { dryRun: true });
  assert.equal(approveRes.handled, false);
  assert.equal(approveRes.ignoredReason, 'forbidden');
  assert.equal(directRuns, 0);
  assert.equal(odiRuns, 0);
});

test('interactive approve/reject buttons preserve sessionId + approvalId across adapters and resolve target session in Odi DM', async () => {
  const outboundMsg = {
    chatId: 'oc-dm-1',
    text: 'Approval needed',
    actions: [
      { id: 'ap-beta-42', sessionId: 'sess-beta', label: 'Approve', kind: 'approve' as const },
      { id: 'ap-beta-42', sessionId: 'sess-beta', label: 'Reject', kind: 'reject' as const },
    ],
  };

  // Verify Feishu, Slack, Discord encode both sessionId and approvalId
  const feishuCard = buildFeishuCardPayload(outboundMsg) as {
    body: { elements: Array<{ tag: string; columns?: Array<{ elements: Array<{ behaviors?: Array<{ value: Record<string, string> }> }> }> }> };
  };
  const feishuActionCol = feishuCard.body.elements.find((e) => e.tag === 'column_set');
  const feishuVal = feishuActionCol?.columns?.[0]?.elements?.[0]?.behaviors?.[0]?.value;
  assert.equal(feishuVal?.targetId, 'ap-beta-42');
  assert.equal(feishuVal?.sessionId, 'sess-beta');

  const slackBlocks = buildSlackBlocks(outboundMsg);
  const slackActions = slackBlocks.find((b) => b.type === 'actions') as { elements: Array<{ value: string }> };
  assert.deepEqual(JSON.parse(slackActions.elements[0]!.value), {
    kind: 'approve',
    targetId: 'ap-beta-42',
    sessionId: 'sess-beta',
  });

  const discordPayload = buildDiscordMessagePayload(outboundMsg);
  const discordRow = discordPayload.components?.[0];
  const discordButton = (discordRow?.components as Array<{ custom_id: string }> | undefined)?.[0];
  assert.equal(discordButton?.custom_id, 'approve:sess-beta:ap-beta-42');

  // End-to-end owner DM button click -> router -> Odi runtime -> answerSessionApproval('sess-beta', 'ap-beta-42', ...)
  const approvalCalls: Array<{ chatId: string; approvalId: string; accepted: boolean }> = [];
  const sessionsDetail = new Map<string, ManagedSessionDetail>([
    ['sess-alpha', {
      chatId: 'sess-alpha',
      title: 'Alpha Session',
      state: 'idle',
      updatedAt: '2026-12-01T10:00:00.000Z',
      messageCount: 2,
      artifactCount: 0,
      pendingApprovalCount: 0,
      digest: 'Alpha',
      artifacts: [],
      approvals: [],
    }],
    ['sess-beta', {
      chatId: 'sess-beta',
      title: 'Beta Session',
      state: 'waiting',
      updatedAt: '2026-12-01T10:01:00.000Z',
      messageCount: 3,
      artifactCount: 0,
      pendingApprovalCount: 1,
      digest: 'Beta waiting approval',
      artifacts: [],
      approvals: [{ id: 'ap-beta-42', title: 'Generate sprite sheet', estimatedCredits: 5 }],
    }],
  ]);
  const sessionsPort: PersonalAgentSessionsPort = {
    listSessions: async () => [...sessionsDetail.values()],
    inspectSession: async (_owner, chatId) => sessionsDetail.get(chatId) ?? null,
    searchSessions: async () => [...sessionsDetail.values()],
    createAndRunSession: async () => ({ chatId: 'sess-new', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
    sendToSession: async () => ({ chatId: 'sess-beta', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
    stopSession: async () => {},
    answerSessionApproval: async (_owner, chatId, approvalId, accepted) => {
      approvalCalls.push({ chatId, approvalId, accepted });
      return {
        chatId,
        state: 'idle',
        assistantText: accepted ? 'Beta approved and completed.' : 'Beta approval rejected.',
        artifacts: [],
        approvals: [],
      };
    },
    renameSession: async () => true,
  };

  const runtime = createPersonalAgentRuntime({
    store: createMemoryPersonalAgentStore(),
    sessions: sessionsPort,
    publicOrigin: 'https://cloud.example.test',
    cloudMode: true,
    schedulerSupported: false,
  });

  const okFeishuFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 7200, data: { message_id: 'om_reply_1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const channel = makeTestChannel();
  const router = createChannelRouter({
    store: makeMemoryChannelStore([channel]),
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(),
    personalAgent: runtime.channelPort,
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: okFeishuFetch,
  });

  const approveClick = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-btn-approve',
    chatId: 'oc-dm-1',
    threadKey: 'oc-dm-1',
    senderId: 'owner-sender',
    chatType: 'dm',
    isMentioned: true,
    text: '/approve',
    interactionAction: { kind: 'approve', targetId: 'ap-beta-42', sessionId: 'sess-beta' },
  }, { dryRun: false });
  assert.equal(approveClick.handled, true);

  const rejectClick = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-btn-reject',
    chatId: 'oc-dm-1',
    threadKey: 'oc-dm-1',
    senderId: 'owner-sender',
    chatType: 'dm',
    isMentioned: true,
    text: '/reject',
    interactionAction: { kind: 'reject', targetId: 'ap-beta-42', sessionId: 'sess-beta' },
  }, { dryRun: false });
  assert.equal(rejectClick.handled, true);

  assert.deepEqual(approvalCalls, [
    { chatId: 'sess-beta', approvalId: 'ap-beta-42', accepted: true },
    { chatId: 'sess-beta', approvalId: 'ap-beta-42', accepted: false },
  ]);
});

test('Feishu non-text fast-path enforces group mention and access policy before replying', async () => {
  const channel = makeTestChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner-sender'],
      groupPolicy: 'mention',
    }),
  });
  const okFeishuFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 7200, data: { message_id: 'om_nontext_1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  let runTurnCalls = 0;
  const baseRunner = makeStubRunner();
  const router = createChannelRouter({
    store: makeMemoryChannelStore([channel]),
    coordinator: createLocalChannelCoordinator(),
    runner: {
      ...baseRunner,
      runTurn: async (...args) => {
        runTurnCalls += 1;
        return baseRunner.runTurn(...args);
      },
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: okFeishuFetch,
  });

  // Unmentioned group non-text message must be ignored with 0 replies
  const unmentionedGroup = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-nontext-1',
    chatId: 'oc-grp-1',
    threadKey: 'oc-grp-1',
    senderId: 'owner-sender',
    chatType: 'group',
    isMentioned: false,
    text: '',
    contextMeta: { nonTextAttachment: true, feishuMessageType: 'image' },
  }, { dryRun: false });
  assert.equal(unmentionedGroup.handled, false);
  assert.equal(unmentionedGroup.replies.length, 0);

  // Unauthorized sender non-text DM must NOT receive phase1AttachmentUnsupported
  const unauthorizedDm = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-nontext-2',
    chatId: 'oc-dm-stranger',
    threadKey: 'oc-dm-stranger',
    senderId: 'stranger-sender',
    chatType: 'dm',
    isMentioned: true,
    text: '',
    contextMeta: { nonTextAttachment: true, feishuMessageType: 'file' },
  }, { dryRun: false });
  assert.equal(unauthorizedDm.handled, false);
  assert.equal(
    unauthorizedDm.replies.some((r) => r.title?.includes('暂不支持该类型附件') || r.title?.includes('not yet supported')),
    false,
  );

  // Authorized sender with @mention in group DOES receive the 0-token friendly guidance card
  const allowedGroup = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-nontext-3',
    chatId: 'oc-grp-1',
    threadKey: 'oc-grp-1',
    senderId: 'owner-sender',
    chatType: 'group',
    isMentioned: true,
    text: '',
    contextMeta: { nonTextAttachment: true, feishuMessageType: 'image' },
  }, { dryRun: false });
  assert.equal(allowedGroup.handled, true);
  assert.equal(allowedGroup.replies[0]?.title, '暂不支持该类型附件');
  assert.ok(allowedGroup.replies[0]?.text.includes('纯文本'));
  assert.ok(!allowedGroup.replies[0]?.text.includes('PNG/JPEG/WebP'));
  assert.ok(allowedGroup.replies[0]?.links?.some((link) => link.url === 'https://cloud.example.test/studio'));
  assert.equal(runTurnCalls, 0);
});

test('Redis rate limiter, multi-slot session concurrency, and bounded fallback inboundWindows eviction work as expected', async () => {
  const fakeRedis = createFakeChannelRedis();
  const rl = createRedisChannelRateLimiter(fakeRedis);
  assert.equal((await rl.consume('sender', 'u-1', 2, 60_000)).allowed, true);
  assert.equal((await rl.consume('sender', 'u-1', 2, 60_000)).allowed, true);
  assert.equal((await rl.consume('sender', 'u-1', 2, 60_000)).allowed, false);

  const conc = createRedisChannelSessionConcurrency(fakeRedis);
  assert.equal(await conc.acquire('ch-1', 'chat-1', 2), true);
  assert.equal(await conc.acquire('ch-1', 'chat-1', 2), true);
  assert.equal(await conc.acquire('ch-1', 'chat-1', 2), false);
  await conc.release('ch-1', 'chat-1');
  assert.equal(await conc.acquire('ch-1', 'chat-1', 2), true);

  // Gateway fallback inboundWindows enforces maxInboundWindowKeys cap & TTL pruning
  const channel = makeTestChannel({ id: 'ch-rl-fallback' });
  const store = makeMemoryChannelStore([channel]);
  const coordinator = createLocalChannelCoordinator();
  const adapter = getChannelAdapter('feishu');
  const origStart = adapter.startTransport;
  let capturedInbound: ((ev: InboundChannelEvent) => Promise<void>) | null = null;
  let handledCount = 0;

  adapter.startTransport = async (_ch, callbacks) => {
    capturedInbound = callbacks.onInbound;
    return { stop: async () => {} };
  };
  try {
    const gm = createChannelGatewayManager({
      store,
      coordinator,
      router: {
        handleInbound: async () => {
          handledCount += 1;
          return { handled: true, replies: [] };
        },
        handleWebhook: async () => ({ status: 200, body: {} }),
        abortChannelTurns: () => 0,
      },
      rateLimitMax: 100,
      rateLimitWindowMs: 5_000,
      maxInboundWindowKeys: 8,
    });
    await gm.reconcile();
    assert.ok(capturedInbound);
    for (let i = 0; i < 6; i += 1) {
      await capturedInbound!({
        channelId: channel.id,
        platform: 'feishu',
        eventId: `ev-win-${i}`,
        chatId: `chat-${i}`,
        threadKey: `chat-${i}`,
        senderId: `sender-${i}`,
        chatType: 'dm',
        isMentioned: true,
        text: 'hi',
      });
    }
    assert.equal(handledCount, 6);
    assert.ok(gm.inboundWindowSize() <= 8, `Expected bounded inboundWindows <= 8, got ${gm.inboundWindowSize()}`);
    gm.pruneInboundWindows(Date.now() + 10_000);
    assert.equal(gm.inboundWindowSize(), 0, 'Expired inbound window entries must be evicted');
    await gm.close();
  } finally {
    adapter.startTransport = origStart;
  }
});

test('gateway manager cancels in-flight channel starts on stop or reload without spawning duplicate instances', async () => {
  const channel = makeTestChannel({ id: 'ch-inflight-1' });
  const store = makeMemoryChannelStore([channel]);
  const coordinator = createLocalChannelCoordinator();
  const adapter = getChannelAdapter('feishu');
  const origStart = adapter.startTransport;

  type DeferredStart = {
    signal?: AbortSignal;
    stopped: boolean;
    resolve: (transport: ActiveChannelTransport) => void;
  };
  const starts: DeferredStart[] = [];

  adapter.startTransport = async (_ch, _cb, opts) => new Promise<ActiveChannelTransport>((resolve) => {
    starts.push({ signal: opts?.signal, stopped: false, resolve });
  });

  try {
    const gm = createChannelGatewayManager({
      store,
      coordinator,
      router: {
        handleInbound: async () => ({ handled: true, replies: [] }),
        handleWebhook: async () => ({ status: 200, body: {} }),
        abortChannelTurns: () => 0,
      },
    });

    // 1. Start in-flight, then stopChannel before startTransport resolves
    const firstReconcile = gm.reconcile();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(starts.length, 1);

    await gm.stopChannel(channel.id);
    assert.equal(starts[0]!.signal?.aborted, true, 'stopChannel must abort in-flight start signal');

    starts[0]!.resolve({
      stop: async () => {
        starts[0]!.stopped = true;
      },
    });
    await firstReconcile;
    assert.equal(starts[0]!.stopped, true, 'Stale in-flight transport must be stopped immediately upon resolving');
    assert.equal(gm.activeCount(), 0);

    // 2. Start gen-2 in-flight, then reloadChannel spawns gen-3 before gen-2 resolves
    const secondReconcile = gm.reconcile();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(starts.length, 2);

    const reloadPromise = gm.reloadChannel(channel.id);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(starts.length, 3);
    assert.equal(starts[1]!.signal?.aborted, true, 'reloadChannel must abort prior in-flight start');

    // Resolve the newer gen-3 first, then resolve stale gen-2 late
    starts[2]!.resolve({
      stop: async () => {
        starts[2]!.stopped = true;
      },
    });
    await reloadPromise;
    assert.equal(gm.activeCount(), 1);
    assert.equal(starts[2]!.stopped, false);

    starts[1]!.resolve({
      stop: async () => {
        starts[1]!.stopped = true;
      },
    });
    await secondReconcile;
    assert.equal(starts[1]!.stopped, true, 'Late-resolving stale generation must stop itself');
    assert.equal(starts[2]!.stopped, false, 'Active generation must remain running');
    assert.equal(gm.activeCount(), 1, 'Must never hold duplicate transport instances');

    await gm.close();
    assert.equal(starts[2]!.stopped, true);
    assert.equal(gm.activeCount(), 0);
  } finally {
    adapter.startTransport = origStart;
  }
});

test('Open Feishu DMs route only the verified owner to the personal agent', async () => {
  const owner = { workspaceId: 'ws-test-1', ownerId: 'owner-1' };
  const channel = makeTestChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open', ownerSenderId: 'ou_owner',
      allowedSenders: ['ou_owner'],
      collaboratorSenders: [],
      groupPolicy: 'mention',
      routingMode: 'personal_agent',
    }),
  });
  const store = makeMemoryChannelStore([channel]);
  const coordinator = createLocalChannelCoordinator();
  const personalAgentTurns: string[] = [];
  const directTurns: string[] = [];
  const okFeishuFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 7200, data: { message_id: 'om_pair_1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const router = createChannelRouter({
    store,
    coordinator,
    runner: {
      ...makeStubRunner(),
      runTurn: async (_o, input) => {
        directTurns.push(input.text);
        return {
          chatId: 'sa-direct-1',
          state: 'idle',
          assistantText: 'Direct reply',
          artifacts: [],
          approvals: [],
        };
      },
    },
    personalAgent: {
      handleChannelTurn: async (_o, input) => {
        personalAgentTurns.push(input.text);
        return {
          handled: true,
          replyText: 'Odi reply',
          command: null,
        };
      },
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: okFeishuFetch,
  });

  for (const senderId of ['ou_owner', 'ou_member']) {
    await router.handleInbound(channel, {
      channelId: channel.id, platform: 'feishu', eventId: senderId, chatId: senderId,
      threadKey: senderId, senderId, chatType: 'dm', isMentioned: true, text: 'hello ' + senderId,
    });
  }
  assert.deepEqual(personalAgentTurns, ['hello ou_owner']);
  assert.deepEqual(directTurns, ['hello ou_member']);
});

test('Feishu pairing approval grants only collaborator access, even to the first sender', async () => {
  const owner = { workspaceId: 'ws-test-1', ownerId: 'owner-1' };
  const channel = makeTestChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
      groupPolicy: 'mention',
      routingMode: 'personal_agent',
    }),
  });
  const store = makeMemoryChannelStore([channel]);
  const coordinator = createLocalChannelCoordinator();
  const personalAgentTurns: string[] = [];
  const directTurns: string[] = [];
  const okFeishuFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 7200, data: { message_id: 'om_pair_1' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const router = createChannelRouter({
    store,
    coordinator,
    runner: {
      ...makeStubRunner(),
      runTurn: async (_o, input) => {
        directTurns.push(input.text);
        return {
          chatId: 'sa-direct-1',
          state: 'idle',
          assistantText: 'Direct reply',
          artifacts: [],
          approvals: [],
        };
      },
    },
    personalAgent: {
      handleChannelTurn: async (_o, input) => {
        personalAgentTurns.push(input.text);
        return {
          handled: true,
          replyText: 'Odi reply',
          command: null,
        };
      },
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: okFeishuFetch,
  });

  const service = createChannelService({
    store,
    coordinator,
    router,
    publicOrigin: 'https://cloud.example.test',
  });

  // 1. Fresh channel: first DM creates a pending collaborator request (never auto-approved)
  const firstDm = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-owner-1',
    chatId: 'oc-owner-dm',
    threadKey: 'oc-owner-dm',
    senderId: 'ou_owner',
    chatType: 'dm',
    isMentioned: true,
    text: 'hello odi',
  }, { dryRun: false });
  assert.equal(firstDm.handled, false);
  assert.equal(firstDm.ignoredReason, 'pairing_required');
  assert.equal(personalAgentTurns.length, 0);
  assert.equal(directTurns.length, 0);

  const pairingsAfterFirst = await store.listPairings(channel.id);
  assert.equal(pairingsAfterFirst.length, 1);
  assert.equal(pairingsAfterFirst[0]!.kind, 'pairing_request');
  assert.equal(pairingsAfterFirst[0]!.status, 'pending');
  assert.equal(pairingsAfterFirst[0]!.role, 'collaborator');

  // 2. Owner explicitly approves pairing -> grants usage only
  const ownerDecision = await service.decidePairing(owner, channel.id, pairingsAfterFirst[0]!.id, true);
  assert.equal(ownerDecision.pairing.status, 'approved');
  assert.deepEqual(ownerDecision.channel.config.allowedSenders, ['ou_owner']);
  assert.deepEqual(ownerDecision.channel.config.collaboratorSenders, ['ou_owner']);

  // 3. The first approved sender cannot use the private agent
  const afterApproveChannel = (await store.getByIdPublic(channel.id))!;
  const ownerDm = await router.handleInbound(afterApproveChannel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-owner-2',
    chatId: 'oc-owner-dm',
    threadKey: 'oc-owner-dm',
    senderId: 'ou_owner',
    chatType: 'dm',
    isMentioned: true,
    text: 'status please',
  }, { dryRun: false });
  assert.equal(ownerDm.handled, true);
  assert.deepEqual(personalAgentTurns, []);
  assert.deepEqual(directTurns, ['status please']);

  // 4. Second sender's pairing_request gets role='collaborator' and does NOT reach Owner's Odi
  const collabFirstDm = await router.handleInbound(afterApproveChannel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-collab-1',
    chatId: 'oc-collab-dm',
    threadKey: 'oc-collab-dm',
    senderId: 'ou_collab',
    chatType: 'dm',
    isMentioned: true,
    text: 'let me in',
  }, { dryRun: false });
  assert.equal(collabFirstDm.handled, false);
  assert.equal(collabFirstDm.ignoredReason, 'pairing_required');

  const collabPairing = (await store.listPairings(channel.id)).find((p) => p.externalSenderId === 'ou_collab');
  assert.ok(collabPairing);
  assert.equal(collabPairing.kind, 'pairing_request');
  assert.equal(collabPairing.role, 'collaborator');

  const collabDecision = await service.decidePairing(owner, channel.id, collabPairing.id, true);
  assert.deepEqual(collabDecision.channel.config.allowedSenders, ['ou_owner', 'ou_collab']);
  assert.deepEqual(collabDecision.channel.config.collaboratorSenders, ['ou_owner', 'ou_collab']);

  const withCollabChannel = (await store.getByIdPublic(channel.id))!;
  const collabDm = await router.handleInbound(withCollabChannel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-collab-2',
    chatId: 'oc-collab-dm',
    threadKey: 'oc-collab-dm',
    senderId: 'ou_collab',
    chatType: 'dm',
    isMentioned: true,
    text: 'direct task from collaborator',
  }, { dryRun: false });
  assert.equal(collabDm.handled, true);
  assert.deepEqual(personalAgentTurns, [], 'Collaborator must never reach owner Odi');
  assert.deepEqual(directTurns, ['status please', 'direct task from collaborator']);

  // 5. Approving a collaborator must never silently assign ownership to the first participant.
  const legacyChannel = makeTestChannel({
    id: 'ch-legacy-1',
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: ['ou_legacy_owner'],
    }),
  });
  await store.create({
    workspaceId: owner.workspaceId,
    ownerId: owner.ownerId,
    platform: 'feishu',
    name: legacyChannel.name,
    transport: legacyChannel.transport,
    credentials: legacyChannel.credentials,
    config: legacyChannel.config,
  });
  const storedLegacy = (await store.listByOwner(owner)).find((c) => c.id !== channel.id)!;
  const legacyReq = await store.createPairing({
    channelId: storedLegacy.id,
    kind: 'pairing_request',
    code: 'LEGACY01',
    externalSenderId: 'ou_legacy_owner',
    role: 'collaborator',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const legacyDecision = await service.decidePairing(owner, storedLegacy.id, legacyReq.id, true);
  assert.deepEqual(legacyDecision.channel.config.allowedSenders, ['ou_legacy_owner']);
  assert.deepEqual(legacyDecision.channel.config.collaboratorSenders, ['ou_legacy_owner']);

  // Even on a fresh channel with no owner, collaborator_invite remains strictly collaborator
  const inviteChannel = await store.create({
    workspaceId: owner.workspaceId,
    ownerId: owner.ownerId,
    platform: 'feishu',
    name: 'Invite Only',
    transport: 'feishu_ws',
    credentials: legacyChannel.credentials,
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
    }),
  });
  const inviteReq = await store.createPairing({
    channelId: inviteChannel.id,
    kind: 'collaborator_invite',
    code: 'INVITE01',
    externalSenderId: 'ou_invited',
    role: 'collaborator',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const inviteDecision = await service.decidePairing(owner, inviteChannel.id, inviteReq.id, true);
  assert.deepEqual(inviteDecision.channel.config.allowedSenders, ['ou_invited']);
  assert.deepEqual(inviteDecision.channel.config.collaboratorSenders, ['ou_invited']);
});

test('owner-scoped AmrPilotSession resolves writable AMR identity, fails closed on revoked/read-only, and propagates lookup errors as 503', async () => {
  const owner = { workspaceId: 'ws-local-1', ownerId: 'usr-local-1' };
  const key = channelPilotSessionKey(owner);
  assert.equal(key, 'channel:ws-local-1:usr-local-1');
  assert.deepEqual(parseChannelPilotSessionKey(key), owner);
  assert.equal(parseChannelPilotSessionKey('pat:abc'), null);
  assert.equal(parseChannelPilotSessionKey('channel:missing-sep'), null);

  let mode: 'ok' | 'read_only' | 'revoked' | 'throw' = 'ok';
  const resolver = createOwnerAmrIdentityResolver({
    authMode: 'oidc',
    authStore: {
      findMembership: async () => ({
        user: { id: owner.ownerId, oidcSub: 'oidc-sub-1', email: null, displayName: 'Owner', avatarUrl: null, planTier: null },
        workspace: {
          id: owner.workspaceId,
          slug: 'ws-1',
          externalWorkspaceId: 'ext-ws-1',
          name: 'WS 1',
          ownerUserId: owner.ownerId,
          defaultModels: {},
        },
        role: 'owner',
      }),
    },
    amrIdentity: {
      lookupIdentity: async () => {
        if (mode === 'throw') throw new Error('AMR identity 503');
        if (mode === 'revoked') return { kind: 'inactive', status: 'suspended' };
        return {
          kind: 'ok',
          data: {
            active: true,
            status: 'active',
            authUserId: 'oidc-sub-1',
            appUserId: 'app-user-1',
            email: null,
            name: 'Owner',
            image: null,
            workspace: {
              workspaceId: 'ext-ws-1',
              workspaceName: 'WS 1',
              workspaceType: 'team',
              workspaceMemberId: 'mem-1',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: mode === 'read_only' ? 'read_only' : 'writable',
            },
          },
        };
      },
    },
  });

  const session = createOwnerPilotSession(owner, resolver);
  assert.equal(session.key, 'channel:ws-local-1:usr-local-1');
  assert.deepEqual(await session.readIdentity(), { actor: 'app-user-1', workspace: 'ext-ws-1' });

  mode = 'read_only';
  assert.equal(await session.readIdentity(), null);

  mode = 'revoked';
  assert.equal(await session.readIdentity(), null);

  mode = 'throw';
  await assert.rejects(() => session.readIdentity(), /AMR identity 503/);

  const pilotAuth = createPilotAuthorization(
    new AmrPilotAuthClient({ baseUrl: 'http://amr.internal:8080', serviceToken: 'svc-tok' }),
    { PILOT_URLS: 'http://pilot.internal:9000' },
  );
  await assert.rejects(
    () => pilotAuth.access(session).open(),
    (err: unknown) => err instanceof Error && (err as { code?: string; status?: number }).code === 'PILOT_AUTH_UNAVAILABLE'
      && (err as { status?: number }).status === 503,
  );
});

test('Slack startTransport emits botIdentity via auth.test and tolerates auth.test failure without blocking connect', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  class FakeWebSocket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor(_url: string) {
      super();
      queueMicrotask(() => {
        this.dispatchEvent(new Event('open'));
      });
    }
    send() {}
    close() {}
  }
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

  try {
    const adapter = getChannelAdapter('slack');
    const statuses: Array<{ status: string; botIdentity?: unknown }> = [];
    const channel = makeTestChannel({
      platform: 'slack',
      transport: 'slack_socket_mode',
      botIdentity: null,
      credentials: { botToken: 'xoxb-test-token', appToken: 'xapp-test-token' },
    });

    const transportOk = await adapter.startTransport!(
      channel,
      {
        onInbound: async () => {},
        onStatus: async (status, _err, botIdentity) => {
          statuses.push({ status, botIdentity });
        },
      },
      {
        fetchImpl: (async (url) => {
          const u = String(url);
          if (u.endsWith('/auth.test')) {
            return Response.json({ ok: true, user_id: 'U_BOT_1', user: 'odi_bot', team: 'OpenDesign Team' });
          }
          if (u.endsWith('/apps.connections.open')) {
            return Response.json({ ok: true, url: 'wss://slack.example.test/ws' });
          }
          return Response.json({ ok: false }, { status: 404 });
        }) as typeof fetch,
      },
    );
    await new Promise((r) => setTimeout(r, 20));
    await transportOk.stop();

    const withIdentity = statuses.find((s) => s.status === 'connected' && s.botIdentity);
    assert.deepEqual(withIdentity?.botIdentity, {
      botId: 'U_BOT_1',
      botUsername: 'odi_bot',
      botName: 'odi_bot',
      teamName: 'OpenDesign Team',
    });

    // auth.test failure must NOT prevent Socket Mode connection
    const failStatuses: Array<{ status: string; error?: string | null }> = [];
    const transportFailProbe = await adapter.startTransport!(
      channel,
      {
        onInbound: async () => {},
        onStatus: async (status, err) => {
          failStatuses.push({ status, error: err });
        },
      },
      {
        fetchImpl: (async (url) => {
          const u = String(url);
          if (u.endsWith('/auth.test')) {
            throw new Error('slack auth.test down');
          }
          if (u.endsWith('/apps.connections.open')) {
            return Response.json({ ok: true, url: 'wss://slack.example.test/ws' });
          }
          return Response.json({ ok: false }, { status: 404 });
        }) as typeof fetch,
      },
    );
    await new Promise((r) => setTimeout(r, 20));
    await transportFailProbe.stop();
    assert.ok(failStatuses.some((s) => s.status === 'connected' && !s.error));
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }
});

import { registerDiscordAdapterTests } from './channels-adapters/discord-cases.test.ts';
import { registerFeishuAdapterTests } from './channels-adapters/feishu-cases.test.ts';
import { registerFeishuDogfoodingTests } from './channels-adapters/feishu-dogfooding.test.ts';

registerDiscordAdapterTests();
registerFeishuAdapterTests();
registerFeishuDogfoodingTests();
