import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkChannelText, normalizeChannelConfig } from '../../shared/channels.ts';
import type { ManagedSessionDetail } from '../../shared/personal-agent.ts';
import { formatDiscordSlashCommandText } from '../../src/channels/adapters/discord.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type { DecryptedChannel, InboundChannelEvent } from '../../src/channels/types.ts';
import { createMemoryPersonalAgentStore } from '../../src/personal-agent/memory-store.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import type { PersonalAgentSessionsPort } from '../../src/personal-agent/types.ts';

export function registerDiscordAdapterTests() {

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

test('Discord adapter ACKs native /new slash command within 3s and chunks >2000-char updateMessage/interaction replies (OPEND-8911, OPEND-8910)', async () => {
  assert.equal(formatDiscordSlashCommandText({ name: 'new' }), '/new');
  assert.equal(
    formatDiscordSlashCommandText({
      name: 'deploy',
      options: [{ name: 'stop', type: 1, options: [{ name: 'project', type: 3, value: 'proj-1' }] }],
    }),
    '/deploy stop proj-1',
  );

  // 1. Slash command INTERACTION_CREATE (type=2) immediately sends type=5 deferred ACK then calls onInbound with interactionToken
  const OriginalWebSocket = globalThis.WebSocket;
  const sockets: FakeDiscordSocket[] = [];
  class FakeDiscordSocket extends EventTarget {
    readyState = 1;
    static OPEN = 1;
    constructor(_url: string) {
      super();
      sockets.push(this);
      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }) }));
      });
    }
    send() {}
    close() { this.readyState = 3; }
  }
  globalThis.WebSocket = FakeDiscordSocket as unknown as typeof WebSocket;

  const adapter = getChannelAdapter('discord');
  const channel = makeTestChannel({
    platform: 'discord',
    transport: 'discord_gateway',
    credentials: { botToken: 'bot-tok-1', applicationId: 'app-123' },
  });

  const apiCalls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const received: InboundChannelEvent[] = [];
  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    apiCalls.push({ url: u, method, body });
    if (u.endsWith('/gateway/bot')) {
      return Response.json({ url: 'wss://discord.example.test' });
    }
    return Response.json({ id: 'msg-discord-1' });
  }) as typeof fetch;

  try {
    const transport = await adapter.startTransport!(
      channel,
      { onInbound: async (ev) => { received.push(ev); } },
      { fetchImpl: fetchStub },
    );
    await new Promise((r) => setTimeout(r, 15));
    const activeSocket = sockets[0];
    assert.ok(activeSocket);
    activeSocket.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        t: 'INTERACTION_CREATE',
        d: {
          id: 'inter-new-1',
          type: 2,
          token: 'tok-abc',
          application_id: 'app-999',
          channel_id: 'dm-chan-1',
          user: { id: 'u-1', username: 'alice' },
          data: { name: 'new' },
        },
      }),
    }));
    // Autocomplete (type=4) must NOT trigger ACK or slash execution
    activeSocket.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        t: 'INTERACTION_CREATE',
        d: {
          id: 'inter-auto-1',
          type: 4,
          token: 'tok-auto',
          application_id: 'app-999',
          channel_id: 'dm-chan-1',
          user: { id: 'u-1', username: 'alice' },
          data: { name: 'deploy', options: [{ name: 'project', value: 'st', focused: true }] },
        },
      }),
    }));
    await new Promise((r) => setTimeout(r, 30));
    await transport.stop();

    const ackCall = apiCalls.find((c) => c.url.includes('/interactions/inter-new-1/tok-abc/callback'));
    assert.ok(ackCall, 'Expected immediate Discord interaction callback ACK');
    assert.deepEqual(ackCall.body, { type: 5 });
    assert.equal(apiCalls.some((c) => c.url.includes('inter-auto-1')), false, 'Autocomplete type=4 must not be ACKed as a command');
    assert.equal(received.length, 1);
    assert.equal(received[0]!.text, '/new');
    assert.equal(received[0]!.contextMeta?.interactionToken, 'tok-abc');
    assert.equal(received[0]!.contextMeta?.applicationId, 'app-999');
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }

  // 2. chunkChannelText never exceeds limit even when Chinese punctuation sits at index === limit
  const cjkBoundary = `${'测'.repeat(2000)}。后续内容`;
  const cjkChunks = chunkChannelText(cjkBoundary, 2000);
  assert.ok(cjkChunks.every((c) => c.length <= 2000), `Expected every chunk <= 2000, got lengths ${cjkChunks.map((c) => c.length)}`);

  // 3. Expired interaction token (401 on @original) falls back to Bot Token channel message send
  apiCalls.length = 0;
  const fallbackFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    apiCalls.push({ url: u, method, body });
    if (u.includes('/webhooks/app-999/expired-tok/messages/@original')) {
      return Response.json({ message: 'Invalid Webhook Token' }, { status: 401 });
    }
    return Response.json({ id: 'msg-fallback-1' });
  }) as typeof fetch;
  const fallbackRes = await adapter.sendMessage(
    channel,
    {
      chatId: 'dm-chan-1',
      text: 'Delivered after 15m',
      contextMeta: { interactionToken: 'expired-tok', applicationId: 'app-999' },
    },
    fallbackFetch,
  );
  assert.equal(fallbackRes.messageId, 'msg-fallback-1');
  assert.ok(apiCalls.some((c) => c.url.endsWith('/channels/dm-chan-1/messages') && c.method === 'POST'));

  // 4. updateMessage >2000 chars patches first chunk and posts remaining chunks sequentially with embeds on last chunk
  apiCalls.length = 0;
  const longText = `${'Arcade history paragraph one. '.repeat(75)}\n\n${'Second long paragraph of arcade history. '.repeat(35)}`;
  assert.ok(longText.length > 2500);
  await adapter.updateMessage!(
    channel,
    'progress-msg-1',
    {
      chatId: 'dm-chan-1',
      title: 'Arcade History',
      text: longText,
      cardTone: 'done',
    },
    fetchStub,
  );
  assert.ok(apiCalls.length >= 2, `Expected PATCH + follow-up POST chunks, got ${apiCalls.length}`);
  assert.equal(apiCalls[0]!.method, 'PATCH');
  assert.ok(apiCalls[0]!.url.endsWith('/channels/dm-chan-1/messages/progress-msg-1'));
  assert.ok(String(apiCalls[0]!.body.content).length <= 2000);
  assert.deepEqual(apiCalls[0]!.body.embeds, []);
  const combined = apiCalls.map((c) => String(c.body.content)).join('\n\n');
  assert.ok(combined.includes('Second long paragraph of arcade history.'), 'Overflow content must not be truncated');
  assert.ok(Array.isArray(apiCalls.at(-1)!.body.embeds), 'Final chunk should carry the embed');
});

test('Discord slash command maps data.resolved.attachments onto InboundChannelEvent.attachments and strips raw snowflake', async () => {
  const channel = makeTestChannel({
    platform: 'discord',
    transport: 'discord_gateway',
    credentials: { botToken: 'bot-tok-att', applicationId: 'app-att' },
    config: normalizeChannelConfig('discord', { accessPolicy: 'allowlist', allowedSenders: ['u-att'] }),
  });
  const adapter = getChannelAdapter('discord');
  const OriginalWebSocket = globalThis.WebSocket;
  const sockets: EventTarget[] = [];
  class FakeWebSocket extends EventTarget {
    readyState = 1;
    send() {}
    close() { this.readyState = 3; }
    constructor() {
      super();
      sockets.push(this);
      setTimeout(() => this.dispatchEvent(new Event('open')), 0);
    }
  }
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

  const received: InboundChannelEvent[] = [];
  const fetchStub = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/gateway/bot')) {
      return Response.json({ url: 'wss://discord.example.test' });
    }
    return Response.json({ id: 'msg-att-1' });
  }) as typeof fetch;

  try {
    const transport = await adapter.startTransport!(
      channel,
      { onInbound: async (ev) => { received.push(ev); } },
      { fetchImpl: fetchStub },
    );
    await new Promise((r) => setTimeout(r, 15));
    sockets[0]!.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        t: 'INTERACTION_CREATE',
        d: {
          id: 'inter-att-1',
          type: 2,
          token: 'tok-att',
          application_id: 'app-att',
          channel_id: 'dm-att-1',
          user: { id: 'u-att', username: 'bob' },
          data: {
            name: 'design',
            options: [
              { name: 'prompt', type: 3, value: 'minimal poster' },
              { name: 'reference', type: 11, value: '123456789012345678' },
            ],
            resolved: {
              attachments: {
                '123456789012345678': {
                  id: '123456789012345678',
                  filename: 'ref.png',
                  content_type: 'image/png',
                  url: 'https://cdn.discordapp.com/attachments/1/2/ref.png',
                },
              },
            },
          },
        },
      }),
    }));
    await new Promise((r) => setTimeout(r, 30));
    await transport.stop();

    assert.equal(received.length, 1);
    assert.equal(received[0]!.text, '/design minimal poster');
    assert.deepEqual(received[0]!.attachments, [
      {
        filename: 'ref.png',
        mimeType: 'image/png',
        url: 'https://cdn.discordapp.com/attachments/1/2/ref.png',
      },
    ]);
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }
});

test('Discord gateway preserves reconnect detail on non-fatal close and restores connected status on RESUMED (OPEND-9124)', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const OriginalSetTimeout = globalThis.setTimeout;
  const sockets: Array<EventTarget & { url: string; sent: Array<Record<string, unknown>>; readyState: number; close: () => void }> = [];
  class FakeDiscordResumeSocket extends EventTarget {
    readyState = 1;
    static OPEN = 1;
    url: string;
    sent: Array<Record<string, unknown>> = [];
    constructor(url: string) {
      super();
      this.url = url;
      sockets.push(this);
      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }) }));
      });
    }
    send(raw: string) {
      this.sent.push(JSON.parse(raw) as Record<string, unknown>);
    }
    close() {
      this.readyState = 3;
    }
  }
  globalThis.WebSocket = FakeDiscordResumeSocket as unknown as typeof WebSocket;
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
    OriginalSetTimeout(fn, typeof ms === 'number' && ms >= 1000 ? 10 : ms, ...args)) as typeof setTimeout;

  const adapter = getChannelAdapter('discord');
  const channel = makeTestChannel({
    platform: 'discord',
    transport: 'discord_gateway',
    credentials: { botToken: 'bot-tok-resume' },
  });
  const statuses: Array<{ status: string; error: string | null | undefined }> = [];
  const fetchStub = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/gateway/bot')) {
      return Response.json({ url: 'wss://discord-initial.example.test' });
    }
    return Response.json({});
  }) as typeof fetch;

  try {
    const transport = await adapter.startTransport!(
      channel,
      {
        onInbound: async () => {},
        onStatus: async (status, error) => {
          statuses.push({ status, error });
        },
      },
      { fetchImpl: fetchStub },
    );
    await new Promise((r) => OriginalSetTimeout(r, 20));
    const firstWs = sockets[0]!;
    assert.ok(firstWs);
    firstWs.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        s: 42,
        t: 'READY',
        d: {
          session_id: 'sess-resume-1',
          resume_gateway_url: 'wss://discord-resume.example.test',
          user: { id: 'bot-99', username: 'NEXU1' },
        },
      }),
    }));
    await new Promise((r) => OriginalSetTimeout(r, 10));
    assert.equal(statuses.at(-1)?.status, 'connected');
    assert.equal(statuses.at(-1)?.error, null);

    // Non-fatal gateway close triggers reconnect with preserved close detail.
    const closeEvt = new Event('close') as Event & { code?: number; reason?: string };
    closeEvt.code = 1006;
    closeEvt.reason = 'Going away';
    firstWs.dispatchEvent(closeEvt);

    await new Promise((r) => OriginalSetTimeout(r, 40));
    const secondWs = sockets[1]!;
    assert.ok(secondWs, 'Expected Discord adapter to open a resume WebSocket');
    assert.ok(secondWs.url.startsWith('wss://discord-resume.example.test'));
    const resumePayload = secondWs.sent.find((msg) => msg.op === 6);
    assert.ok(resumePayload, 'Expected op:6 RESUME frame on reconnect');

    const connectingStatusesAfterClose = statuses.slice(2);
    assert.ok(connectingStatusesAfterClose.length >= 2);
    for (const entry of connectingStatusesAfterClose) {
      assert.equal(entry.status, 'connecting');
      assert.equal(entry.error, 'Discord Gateway closed (1006: Going away); reconnecting...');
    }

    // Receiving RESUMED restores connected status and clears reconnect detail.
    secondWs.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ op: 0, s: 43, t: 'RESUMED', d: {} }),
    }));
    await new Promise((r) => OriginalSetTimeout(r, 10));
    assert.deepEqual(statuses.at(-1), { status: 'connected', error: null });

    // Non-resumable close code 4009 clears stale resume session so next reconnect performs fresh IDENTIFY (op:2).
    const timeoutClose = new Event('close') as Event & { code?: number; reason?: string };
    timeoutClose.code = 4009;
    timeoutClose.reason = 'Session timed out';
    secondWs.dispatchEvent(timeoutClose);
    await new Promise((r) => OriginalSetTimeout(r, 40));
    const thirdWs = sockets[2]!;
    assert.ok(thirdWs, 'Expected Discord adapter to reconnect after 4009');
    assert.ok(thirdWs.url.startsWith('wss://discord-initial.example.test'));
    assert.ok(thirdWs.sent.some((msg) => msg.op === 2), 'Expected fresh op:2 IDENTIFY after 4009');
    assert.equal(thirdWs.sent.some((msg) => msg.op === 6), false);

    await transport.stop();
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
    globalThis.setTimeout = OriginalSetTimeout;
  }
});

test('Discord button interactions validate custom_id kind, preserve slash text, and route cleanly through Odi in owner DM (P0 A18)', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const sockets: EventTarget[] = [];
  class FakeDiscordButtonSocket extends EventTarget {
    readyState = 1;
    static OPEN = 1;
    constructor(_url: string) {
      super();
      sockets.push(this);
      queueMicrotask(() => {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }) }));
      });
    }
    send() {}
    close() { this.readyState = 3; }
  }
  globalThis.WebSocket = FakeDiscordButtonSocket as unknown as typeof WebSocket;

  const adapter = getChannelAdapter('discord');
  const channel = makeTestChannel({
    id: 'ch-discord-btn-1',
    platform: 'discord',
    transport: 'discord_gateway',
    credentials: { botToken: 'bot-tok-btn', applicationId: 'app-btn-1' },
    config: normalizeChannelConfig('discord', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner-discord-1'],
      routingMode: 'personal_agent',
    }),
  });

  const apiCalls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
  const received: InboundChannelEvent[] = [];
  const approvalCalls: Array<{ chatId: string; approvalId: string; accepted: boolean }> = [];

  const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    apiCalls.push({ url: u, method, body });
    if (u.endsWith('/gateway/bot')) {
      return Response.json({ url: 'wss://discord.example.test' });
    }
    return Response.json({ id: 'msg-discord-btn-1' });
  }) as typeof fetch;

  const betaSession: ManagedSessionDetail = {
    chatId: 'sess-beta',
    title: 'Beta Session',
    state: 'waiting',
    updatedAt: '2026-12-01T10:01:00.000Z',
    messageCount: 3,
    artifactCount: 0,
    pendingApprovalCount: 1,
    digest: 'Waiting for approval',
    artifacts: [],
    approvals: [{ id: 'ap-beta-42', title: 'Generate sprite sheet', estimatedCredits: 5 }],
  };
  const sessionsPort: PersonalAgentSessionsPort = {
    listSessions: async () => [betaSession],
    inspectSession: async (_owner, chatId) => (chatId === 'sess-beta' ? betaSession : null),
    searchSessions: async () => [betaSession],
    createAndRunSession: async () => ({ chatId: 'sess-new', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
    sendToSession: async () => ({ chatId: 'sess-beta', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
    stopSession: async () => {},
    answerSessionApproval: async (_owner, chatId, approvalId, accepted) => {
      approvalCalls.push({ chatId, approvalId, accepted });
      return {
        chatId,
        state: 'idle',
        assistantText: accepted ? 'Approved via Discord button.' : 'Rejected via Discord button.',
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

  const router = createChannelRouter({
    store: {
      getSession: async () => null,
      upsertSession: async (input) => ({
        ...input,
        externalSenderName: input.externalSenderName ?? null,
        contextMeta: input.contextMeta ?? null,
        lastMessageAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      recordMessage: async () => ({}) as never,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => ({ chatId: 'sa-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'sa-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async () => null,
    },
    personalAgent: runtime.channelPort,
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: fetchStub,
  });

  const dispatchButton = (ws: EventTarget, id: string, customId: string) => {
    ws.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        t: 'INTERACTION_CREATE',
        d: {
          id,
          type: 3,
          token: `tok-${id}`,
          channel_id: 'dm-owner-1',
          user: { id: 'owner-discord-1', username: 'owner' },
          data: { component_type: 2, custom_id: customId },
        },
      }),
    }));
  };

  try {
    const transport = await adapter.startTransport!(
      channel,
      {
        onInbound: async (ev) => {
          received.push(ev);
          if (ev.interactionAction?.kind === 'approve' || ev.interactionAction?.kind === 'reject') {
            await router.handleInbound(channel, ev, { dryRun: false, adapter });
          }
        },
      },
      { fetchImpl: fetchStub },
    );
    await new Promise((r) => setTimeout(r, 15));
    const activeSocket = sockets[0]!;
    assert.ok(activeSocket);

    // Unknown custom_id kinds and empty targets must be ignored without callback ACK or onInbound.
    dispatchButton(activeSocket, 'btn-unknown-1', 'delete:sess-beta:ap-beta-42');
    dispatchButton(activeSocket, 'btn-unknown-2', 'admin:proj-1');
    dispatchButton(activeSocket, 'btn-empty-target', 'approve:');

    // Valid approve, reject, and deploy buttons emit /<kind> text and typed interactionAction.
    dispatchButton(activeSocket, 'btn-approve-1', 'approve:sess-beta:ap-beta-42');
    dispatchButton(activeSocket, 'btn-reject-1', 'reject:sess-beta:ap-beta-42');
    dispatchButton(activeSocket, 'btn-deploy-1', 'deploy:proj-9');

    await new Promise((r) => setTimeout(r, 60));
    await transport.stop();

    assert.equal(apiCalls.some((c) => c.url.includes('btn-unknown-1')), false, 'Unknown button kind must not send Discord ACK');
    assert.equal(apiCalls.some((c) => c.url.includes('btn-unknown-2')), false, 'Unknown button kind must not send Discord ACK');
    assert.equal(apiCalls.some((c) => c.url.includes('btn-empty-target')), false, 'Empty targetId must not send Discord ACK');

    assert.equal(received.length, 3);
    assert.equal(received[0]!.text, '/approve');
    assert.deepEqual(received[0]!.interactionAction, { kind: 'approve', sessionId: 'sess-beta', targetId: 'ap-beta-42' });
    assert.equal(received[1]!.text, '/reject');
    assert.deepEqual(received[1]!.interactionAction, { kind: 'reject', sessionId: 'sess-beta', targetId: 'ap-beta-42' });
    assert.equal(received[2]!.text, '/deploy');
    assert.deepEqual(received[2]!.interactionAction, { kind: 'deploy', targetId: 'proj-9' });

    assert.deepEqual(approvalCalls, [
      { chatId: 'sess-beta', approvalId: 'ap-beta-42', accepted: true },
      { chatId: 'sess-beta', approvalId: 'ap-beta-42', accepted: false },
    ]);
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }
});

}
