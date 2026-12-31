import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { normalizeChannelConfig, type ChannelPlatform } from '../../shared/channels.ts';
import { VERSION } from '../../shared/version.ts';
import { createTurnJobConsumerHandler } from '../../src/channels/cloud-turn-job-bridge.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import { createInMemoryCloudTurnJobPort } from '../../src/channels/turn-job-port.ts';
import type { ChannelStorePort, DecryptedChannel } from '../../src/channels/types.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { CHANNEL_METRIC_PLATFORMS, metricsRegistry } from '../../src/observability/metrics.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import type { PersonalAgentStorePort } from '../../src/personal-agent/types.ts';
import { validateV2Event } from '../../tracking/v2/contract.ts';
import { V2_CHANNEL_PLATFORMS } from '../../tracking/v2/enums.ts';

function makeChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  const platform: ChannelPlatform = overrides.platform ?? 'feishu';
  return {
    id: overrides.id ?? '11111111-1111-4111-8111-111111111111',
    workspaceId: overrides.workspaceId ?? 'ws-track-1',
    ownerId: overrides.ownerId ?? 'owner-track-1',
    platform,
    name: overrides.name ?? 'Track Test Bot',
    enabled: overrides.enabled ?? true,
    transport: overrides.transport ?? (platform === 'discord' ? 'discord_gateway' : platform === 'slack' ? 'slack_socket_mode' : 'feishu_ws'),
    config: overrides.config ?? normalizeChannelConfig(platform, { accessPolicy: 'open' }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'v1:placeholder',
    webhookSecretHash: null,
    botIdentity: null,
    status: overrides.status ?? 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: now,
    updatedAt: now,
    credentials: overrides.credentials ?? { appId: 'cli_test', appSecret: 'sec_test' },
  };
}

function createMinimalChannelStore(initial: DecryptedChannel[] = []): ChannelStorePort {
  const rows = new Map<string, DecryptedChannel>(initial.map((c) => [c.id, c]));
  return {
    listByOwner: async (owner) =>
      [...rows.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const found = rows.get(id);
      return found && found.workspaceId === owner.workspaceId && found.ownerId === owner.ownerId ? found : null;
    },
    getByIdPublic: async (id) => rows.get(id) ?? null,
    listEnabledPersistent: async () => [...rows.values()].filter((c) => c.enabled),
    create: async () => {
      throw new Error('not implemented');
    },
    update: async () => null,
    updateRuntimeState: async () => {},
    delete: async () => false,
    getSession: async () => null,
    upsertSession: async (input) => ({
      channelId: input.channelId,
      externalThreadKey: input.externalThreadKey,
      externalChatId: input.externalChatId,
      externalSenderId: input.externalSenderId,
      externalSenderName: input.externalSenderName ?? null,
      superAgentChatId: input.superAgentChatId,
      contextMeta: input.contextMeta ?? null,
      lastMessageAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    deleteSession: async () => {},
    listSessions: async () => [],
    listPairings: async () => [],
    findPendingPairingBySender: async () => null,
    findPairingByCode: async () => null,
    findPairingById: async () => null,
    createPairing: async () => {
      throw new Error('not implemented');
    },
    updatePairingStatus: async () => null,
    recordMessage: async (input) => ({
      id: `msg-${Date.now()}`,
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

function createInMemoryPersonalAgentStore(): PersonalAgentStorePort {
  let profile = {
    name: 'Odi',
    persona: 'Helpful assistant',
    activeWorkerChatId: null as string | null,
    paused: false,
    proactivePushEnabled: true,
    compactedDigest: null as string | null,
    compactedThroughMessageId: null as string | null,
    compactedMessageCount: 0,
    compactionCount: 0,
    lastCompactedAt: null as string | null,
    updatedAt: new Date().toISOString(),
  };
  const messages: Array<{
    id: string;
    role: 'user' | 'assistant' | 'event';
    title?: string;
    text: string;
    source: { kind: 'web' | 'channel' | 'worker' | 'schedule'; platform?: ChannelPlatform; channelId?: string; channelName?: string; senderName?: string; workerChatId?: string };
    createdAt: string;
  }> = [];

  return {
    getProfile: async () => ({ ...profile }),
    updateProfile: async (_owner, patch) => {
      profile = { ...profile, ...patch, updatedAt: new Date().toISOString() };
      return { ...profile };
    },
    listMessages: async () => [...messages],
    listAllMessages: async () => [...messages],
    listUncompactedMessages: async () => ({ compactedCount: 0, uncompacted: [...messages] }),
    countMessages: async () => ({ total: messages.length, archived: 0, hot: messages.length }),
    listMessagesPage: async () => ({
      messages: [...messages],
      hasMore: false,
      totalMessages: messages.length,
      oldestMessageId: messages[0]?.id ?? null,
      newestMessageId: messages.at(-1)?.id ?? null,
    }),
    getMessageById: async (_owner, id) => messages.find((m) => m.id === id) ?? null,
    listMessagesAround: async () => ({
      messages: [...messages],
      targetFound: false,
      hasBefore: false,
      hasAfter: false,
      oldestMessageId: messages[0]?.id ?? null,
      newestMessageId: messages.at(-1)?.id ?? null,
      totalMessages: messages.length,
    }),
    searchMessages: async () => [],
    deleteMessage: async (_owner, id) => {
      const idx = messages.findIndex((m) => m.id === id);
      if (idx < 0) return false;
      messages.splice(idx, 1);
      return true;
    },
    exportMessages: async () => ({ messages: [...messages], hasMore: false, totalMessages: messages.length, nextAfterMessageId: null }),
    appendAuditLog: async (_owner, entry) => ({
      id: entry.id ?? `audit-${Date.now()}`,
      createdAt: entry.createdAt ?? new Date().toISOString(),
      ...entry,
    }),
    listAuditLogs: async () => [],
    listCompactions: async () => [],
    appendCompaction: async (_owner, entry) => ({
      id: entry.id ?? `cmp-${Date.now()}`,
      createdAt: entry.createdAt ?? new Date().toISOString(),
      ...entry,
    }),
    appendMessage: async (_owner, msg) => {
      const saved = {
        id: msg.id ?? `m-${messages.length + 1}`,
        createdAt: msg.createdAt ?? new Date().toISOString(),
        ...msg,
      };
      messages.push(saved);
      return saved;
    },
    toggleMessageReaction: async () => null,
    listMemories: async () => [],
    upsertMemory: async (_owner, input) => ({
      id: `mem-${Date.now()}`,
      scope: input.scope,
      key: input.key,
      content: input.content,
      origin: input.origin ?? 'auto',
      sourceLabel: input.sourceLabel,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    deleteMemory: async () => false,
    listActivities: async () => [],
    upsertActivity: async (_owner, input) => ({
      id: input.id ?? `act-${Date.now()}`,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      status: input.status,
      chatId: input.chatId,
      platform: input.platform as ChannelPlatform | undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    listSchedules: async () => [],
    createSchedule: async () => {
      throw new Error('Not implemented in unit test');
    },
    updateSchedule: async () => null,
    deleteSchedule: async () => false,
    getBriefPreferences: async () => ({ dismissedIds: [], feedback: {} }),
    recordBriefFeedback: async () => ({ dismissedIds: [], feedback: {} }),
  };
}

describe('OPEND-9855 Tracking v2 optional channel_platform attribution on turn_finished', () => {
  beforeEach(() => {
    metricsRegistry.resetMetrics();
  });

  it('validates channel_platform enum values on turn_finished while keeping it optional for Web Odi', () => {
    const now = new Date().toISOString();
    const base = {
      event_id: '11111111-1111-4111-8111-111111111111',
      event_name: 'turn_finished',
      schema_version: 2,
      occurred_at: now,
      received_at: now,
      emitter: 'server',
      product: 'opendesign',
      surface: 'cloud_web',
      app_version: '1.0.0',
      app_commit: 'abcdef0',
      env: 'production',
      trace_id: 'tr-1',
      account_id: 'acc-1',
      workspace_id: 'ws-1',
      workspace_type: 'personal',
      distinct_id: 'acc-1',
      is_internal: false,
      is_bot: false,
      studio: 'odi',
      work_type: 'none',
      turn_id: 'turn-1',
      chat_id: 'chat-1',
      turn_index: 1,
      outcome: 'success',
      is_work_modified: false,
      is_usable_after_turn: false,
      is_work_usable_before_turn: false,
      duration_ms: 100,
      tool_call_count: 0,
      tool_failure_count: 0,
      attachment_count: 0,
      model_id: 'odi-default',
    };

    assert.deepEqual(
      CHANNEL_METRIC_PLATFORMS,
      V2_CHANNEL_PLATFORMS,
      'Prometheus channel metric platforms and Tracking v2 channel_platform enum must stay in lockstep',
    );
    const webRes = validateV2Event(base);
    assert.equal(webRes.ok, true, `Web Odi turn_finished without channel_platform must stay valid: ${webRes.errors.join('; ')}`);
    assert.equal(validateV2Event({ ...base, channel_platform: 'feishu' }).ok, true);
    assert.equal(validateV2Event({ ...base, channel_platform: 'discord' }).ok, true);
    assert.equal(validateV2Event({ ...base, channel_platform: 'slack' }).ok, true);
    assert.equal(validateV2Event({ ...base, channel_platform: 'other' }).ok, true);
    assert.equal(validateV2Event({ ...base, channel_platform: 'telegram' }).ok, false, 'unknown channel_platform must be rejected');
  });

  it('emits channel_platform on external channel turns (bridge, router, runtime) and omits it on Web Odi turns', async () => {
    const capturedBatches: Array<Array<{ event: string; properties: Record<string, unknown> }>> = [];
    const dropped: Array<{ reason: string; detail?: unknown }> = [];
    const cloudTracking = createCloudTracking(
      VERSION,
      {
        NODE_ENV: 'test',
        APP_TRACKING_ENABLED: 'true',
        APP_TRACKING_ENV: 'test',
        APP_TRACKING_TEST_RUN_ID: '11111111-1111-4111-8111-111111111111',
        APP_POSTHOG_TOKEN: 'phc_test_channel_platform_token_123456',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_COMMIT: 'abcdef0',
      },
      {
        serviceEntrypoint: 'worker-channels',
        posthogFetch: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            batch?: Array<{ event: string; properties: Record<string, unknown> }>;
          };
          if (Array.isArray(body.batch)) capturedBatches.push(body.batch);
          return new Response(JSON.stringify({ status: 1 }), { status: 200 });
        },
        onDroppedEvent: (reason, detail) => {
          dropped.push({ reason, detail });
        },
      },
    );

    const sessions = {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => ({ chatId: 'sa-1', state: 'idle' as const, assistantText: 'ok', artifacts: [], approvals: [] }),
      sendToSession: async () => ({ chatId: 'sa-1', state: 'idle' as const, assistantText: 'ok', artifacts: [], approvals: [] }),
      stopSession: async () => {},
      answerSessionApproval: async () => ({ chatId: 'sa-1', state: 'idle' as const, assistantText: 'ok', artifacts: [], approvals: [] }),
      renameSession: async () => true,
    };

    // 1. PersonalAgentRuntime: Web Odi omits channel_platform; Feishu channel turn sets channel_platform='feishu'.
    const runtime = createPersonalAgentRuntime({
      store: createInMemoryPersonalAgentStore(),
      sessions,
      publicOrigin: 'https://cloud.opendesign.test',
      brain: { runTurn: async () => ({ text: 'Hello from Odi!' }) },
      cloudMode: true,
      schedulerSupported: false,
      cloudTracking,
    });
    const paOwner = {
      workspaceId: 'ws-track-1',
      ownerId: 'owner-track-1',
      appUserId: 'acc-ext-1',
      externalWorkspaceId: 'ws-ext-1',
      workspaceType: 'personal' as const,
    };

    await runtime.handleTurn(paOwner, { text: 'hello odi' }, { kind: 'web' }, { requestId: 'req-web-1' });
    await runtime.handleTurn(
      paOwner,
      { text: 'hello from feishu' },
      { kind: 'channel', platform: 'feishu', channelId: 'ch-feishu-1' },
      { requestId: 'req-feishu-1' },
    );

    // 1b. PersonalAgentRuntime failure path on channel still emits channel_platform='feishu'.
    const failingRuntime = createPersonalAgentRuntime({
      store: createInMemoryPersonalAgentStore(),
      sessions,
      publicOrigin: 'https://cloud.opendesign.test',
      brain: {
        runTurn: async () => {
          throw new CloudError('QUOTA_EXCEEDED', 'Insufficient credits', {
            status: 402,
            details: {
              billingGate: 'amr_preflight',
              billingCode: 'insufficient_balance',
              errorCode: 'BILLING_INSUFFICIENT_CREDITS',
              httpStatus: 402,
            },
          });
        },
      },
      cloudMode: true,
      schedulerSupported: false,
      cloudTracking,
    });
    await assert.rejects(() =>
      failingRuntime.handleTurn(
        paOwner,
        { text: 'trigger error' },
        { kind: 'channel', platform: 'feishu', channelId: 'ch-feishu-1' },
        { requestId: 'req-feishu-fail-1' },
      ),
    );

    // 2. ChannelRouter direct turn (Slack) sets channel_platform='slack'.
    const slackChannel = makeChannel({
      id: '22222222-2222-4222-8222-222222222222',
      platform: 'slack',
    });
    const store = createMinimalChannelStore([slackChannel]);
    const router = createChannelRouter({
      store,
      coordinator: createLocalChannelCoordinator(),
      runner: {
        runTurn: async () => ({ chatId: 'sa-slack-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'sa-slack-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
        getChat: async () => null,
      },
      publicOrigin: 'https://cloud.opendesign.test',
      cloudTracking,
      resolveTrackingActor: async () => ({
        accountId: 'acc-ext-1',
        workspaceId: 'ws-ext-1',
        workspaceType: 'personal',
        studio: 'odi',
        workType: 'none',
        surface: 'cloud_web',
      }),
    });
    await router.handleInbound(
      slackChannel,
      {
        channelId: slackChannel.id,
        platform: 'slack',
        eventId: 'ev-slack-1',
        chatId: 'C12345',
        threadKey: 'C12345',
        senderId: 'U12345',
        chatType: 'dm',
        isMentioned: true,
        text: 'make a poster',
      },
      {
        adapter: {
          platform: 'slack',
          testConnection: async () => ({ ok: true }),
          sendMessage: async () => ({ messageId: 'm-slack-1' }),
        },
      },
    );

    // 3. TurnJobConsumerHandler (Discord run_turn) sets channel_platform='discord'.
    const discordChannel = makeChannel({
      id: '33333333-3333-4333-8333-333333333333',
      platform: 'discord',
    });
    const turnJobs = createInMemoryCloudTurnJobPort();
    const bridgeStore = createMinimalChannelStore([discordChannel]);
    const handler = createTurnJobConsumerHandler({
      turnJobs,
      routerDeps: {
        store: bridgeStore,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => ({ chatId: 'sa-dc-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'sa-dc-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.test',
      },
      runner: {
        runTurn: async () => ({ chatId: 'sa-dc-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'sa-dc-1', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] }),
        getChat: async () => null,
      },
      sessions,
      cloudTracking,
      resolveTrackingActor: async () => ({
        accountId: 'acc-ext-1',
        workspaceId: 'ws-ext-1',
        workspaceType: 'personal',
        studio: 'odi',
        workType: 'none',
        surface: 'cloud_web',
      }),
    });
    const discordJob = await turnJobs.submit({
      idempotencyKey: 'idem-dc-track',
      workspaceId: discordChannel.workspaceId,
      channelId: discordChannel.id,
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: discordChannel.workspaceId, ownerId: discordChannel.ownerId },
        input: {
          channelId: discordChannel.id,
          title: 'Discord task',
          text: 'build a card',
          requestId: 'req-dc-track',
          inboundContext: {
            platform: 'discord',
            chatId: 'dc-chan-1',
            threadKey: 'dc-chan-1',
            senderId: 'dc-user-1',
          },
        },
      },
    });
    await handler(discordJob);

    await cloudTracking.flush();
    await cloudTracking.shutdown();

    assert.deepEqual(dropped, [], `expected 0 dropped tracking events, got: ${JSON.stringify(dropped)}`);
    const turns = capturedBatches.flat().filter((e) => e.event === 'turn_finished');
    assert.equal(turns.length, 5, `expected 5 turn_finished events (web, feishu ok, feishu fail, slack, discord), got ${turns.length}`);

    const [webTurn, feishuTurn, feishuFailTurn, slackTurn, discordTurn] = turns;
    assert.equal(webTurn?.properties.surface, 'cloud_web');
    assert.equal(webTurn?.properties.channel_platform, undefined, 'Web Odi turn must NOT set channel_platform');

    assert.equal(feishuTurn?.properties.surface, 'cloud_web');
    assert.equal(feishuTurn?.properties.channel_platform, 'feishu');

    assert.equal(feishuFailTurn?.properties.outcome, 'failure');
    assert.equal(feishuFailTurn?.properties.channel_platform, 'feishu');

    assert.equal(slackTurn?.properties.surface, 'cloud_web');
    assert.equal(slackTurn?.properties.channel_platform, 'slack');

    assert.equal(discordTurn?.properties.surface, 'cloud_web');
    assert.equal(discordTurn?.properties.channel_platform, 'discord');
  });
});
