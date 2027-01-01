import assert from 'node:assert/strict';
import http from 'node:http';
import { beforeEach, describe, it } from 'node:test';
import type { Redis } from 'ioredis';
import { normalizeChannelConfig, type ChannelPlatform } from '../../shared/channels.ts';
import type { CloudTrackingBridgeActor, CloudTrackingBridgeHooks } from '../../shared/cloud-tracking-bridge.ts';
import { VERSION } from '../../shared/version.ts';
import { clearCloudTrackingActorCacheForTests, getCloudTrackingBridge, installCloudTrackingBridgeHooks, runWithCloudTrackingActor } from '../../gateway/cloud-tracking-context.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import { createCloudChannelBridgeMethods } from '../../src/channels/cloud-bridge-turn.ts';
import { createTurnJobConsumerHandler } from '../../src/channels/cloud-turn-job-bridge.ts';
import { ChannelCredentialCipher } from '../../src/channels/crypto.ts';
import { createChannelGatewayManager } from '../../src/channels/gateway-manager.ts';
import {
  classifyChannelTurnJobFailure,
  classifyOdiOrChannelTurnFailure,
  isExpectedPreTurnRejectionError,
} from '../../src/channels/observability.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createChannelService } from '../../src/channels/service.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import {
  createInMemoryCloudTurnJobPort,
  createRedisCloudTurnJobPort,
  TURN_JOB_REDIS_KEYS,
} from '../../src/channels/turn-job-port.ts';
import type {
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  InboundChannelEvent,
} from '../../src/channels/types.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import {
  deliverChannelCallback,
  startChannelsWorker,
  validateChannelsWorkerEncryptionKey,
} from '../../src/entrypoints/worker-channels.ts';
import {
  CHANNEL_TURNJOB_DURATION_BUCKETS_SECONDS,
  METRICS_CONTENT_TYPE,
  metricsRegistry,
  recordChannelBotTest,
  recordChannelCallbackDelivery,
  recordChannelCryptoError,
  recordChannelGatewayEvent,
  recordChannelInbound,
  recordChannelPairing,
  recordChannelTurnJobTerminal,
  recordOdiBrainLlmDuration,
  recordOdiToolCallDuration,
  recordOdiTurnDuration,
  registerChannelsMetricsCollector,
  renderPrometheusMetrics,
  resetMetricsForTests,
} from '../../src/observability/metrics.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import type {
  PersonalAgentBrainPort,
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
  PersonalAgentStorePort,
} from '../../src/personal-agent/types.ts';

async function httpGet(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return await new Promise((resolve, reject) => {
    const req = http.request(url, { method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function getMetricValue(
  name: string,
  expectedLabels: Record<string, string> = {},
): Promise<number | undefined> {
  const families = await metricsRegistry.getMetricsAsJSON();
  const family = families.find((f) => f.name === name);
  if (!family) return undefined;
  const match = family.values.find((entry) =>
    Object.entries(expectedLabels).every(([k, v]) => entry.labels[k] === v),
  );
  return match?.value;
}

function makeChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  const platform: ChannelPlatform = overrides.platform ?? 'feishu';
  return {
    id: overrides.id ?? '11111111-1111-4111-8111-111111111111',
    workspaceId: overrides.workspaceId ?? 'ws-obs-1',
    ownerId: overrides.ownerId ?? 'owner-obs-1',
    platform,
    name: overrides.name ?? 'Obs Test Bot',
    enabled: overrides.enabled ?? true,
    transport: overrides.transport ?? (platform === 'discord' ? 'discord_gateway' : platform === 'slack' ? 'slack_socket_mode' : 'feishu_ws'),
    config: overrides.config ?? normalizeChannelConfig(platform, { accessPolicy: 'pairing', allowedSenders: ['sender-allowed'] }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'v1:placeholder',
    webhookSecretHash: null,
    botIdentity: overrides.botIdentity ?? null,
    status: overrides.status ?? 'disconnected',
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
  const pairings: Array<{
    id: string;
    channelId: string;
    kind: 'pairing_request' | 'collaborator_invite';
    code: string;
    externalSenderId: string | null;
    externalSenderName: string | null;
    role: string;
    status: 'pending' | 'approved' | 'rejected' | 'expired' | 'used';
    expiresAt: string;
    createdAt: string;
    updatedAt: string;
  }> = [];

  return {
    listByOwner: async (owner) =>
      [...rows.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const found = rows.get(id);
      return found && found.workspaceId === owner.workspaceId && found.ownerId === owner.ownerId ? found : null;
    },
    getByIdPublic: async (id) => rows.get(id) ?? null,
    listEnabledPersistent: async () => [...rows.values()].filter((c) => c.enabled),
    create: async (input) => {
      const rec = makeChannel({
        id: input.id,
        workspaceId: input.workspaceId,
        ownerId: input.ownerId,
        platform: input.platform,
        name: input.name,
        enabled: input.enabled,
        transport: input.transport,
        config: input.config,
        credentials: input.credentials,
      });
      rows.set(rec.id, rec);
      return rec;
    },
    update: async (owner, id, patch) => {
      const existing = rows.get(id);
      if (!existing || existing.workspaceId !== owner.workspaceId || existing.ownerId !== owner.ownerId) return null;
      const updated: DecryptedChannel = {
        ...existing,
        ...patch,
        config: patch.config ?? existing.config,
        credentials: patch.credentials ?? existing.credentials,
      };
      rows.set(id, updated);
      return updated;
    },
    updateRuntimeState: async (id, patch) => {
      const existing = rows.get(id);
      if (!existing) return;
      rows.set(id, { ...existing, ...patch });
    },
    delete: async (owner, id) => {
      const existing = rows.get(id);
      if (!existing || existing.workspaceId !== owner.workspaceId || existing.ownerId !== owner.ownerId) return false;
      rows.delete(id);
      return true;
    },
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
    listPairings: async (channelId) => pairings.filter((p) => p.channelId === channelId),
    findPendingPairingBySender: async (channelId, senderId) =>
      pairings.find((p) => p.channelId === channelId && p.externalSenderId === senderId && p.status === 'pending') ?? null,
    findPairingByCode: async (channelId, code) =>
      pairings.find((p) => p.channelId === channelId && p.code === code) ?? null,
    findPairingById: async (channelId, pairingId) =>
      pairings.find((p) => p.channelId === channelId && p.id === pairingId) ?? null,
    createPairing: async (input) => {
      const now = new Date().toISOString();
      const rec = {
        id: `pair-${pairings.length + 1}`,
        channelId: input.channelId,
        kind: input.kind,
        code: input.code,
        externalSenderId: input.externalSenderId ?? null,
        externalSenderName: input.externalSenderName ?? null,
        role: input.role ?? 'owner',
        status: 'pending' as const,
        expiresAt: input.expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      pairings.push(rec);
      return rec;
    },
    updatePairingStatus: async (channelId, pairingId, status) => {
      const found = pairings.find((p) => p.channelId === channelId && p.id === pairingId);
      if (!found) return null;
      found.status = status;
      found.updatedAt = new Date().toISOString();
      return found;
    },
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

function createNoopSessionsPort(): PersonalAgentSessionsPort {
  return {
    listSessions: async () => [],
    inspectSession: async () => null,
    searchSessions: async () => [],
    createAndRunSession: async () => ({
      chatId: 'sa-chat-1',
      state: 'idle',
      assistantText: 'Done',
      artifacts: [],
      approvals: [],
    }),
    sendToSession: async () => ({
      chatId: 'sa-chat-1',
      state: 'idle',
      assistantText: 'Done',
      artifacts: [],
      approvals: [],
    }),
    stopSession: async () => {},
    answerSessionApproval: async () => ({
      chatId: 'sa-chat-1',
      state: 'idle',
      assistantText: 'Done',
      artifacts: [],
      approvals: [],
    }),
    renameSession: async () => true,
  };
}

function createTestCloudTracking() {
  const batches: Array<{ batch: Array<Record<string, unknown>> }> = [];
  const dropped: Array<{ reason: string; detail?: unknown }> = [];
  const tracking = createCloudTracking(
    VERSION,
    {
      NODE_ENV: 'test',
      APP_TRACKING_ENABLED: 'true',
      APP_TRACKING_ENV: 'test',
      APP_TRACKING_TEST_RUN_ID: '11111111-1111-4111-8111-111111111111',
      APP_POSTHOG_TOKEN: 'phc_test_worker_channels_token_123456',
      APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    },
    {
      serviceEntrypoint: 'worker-channels',
      posthogFetch: async (_url, init) => {
        batches.push(JSON.parse(String(init?.body ?? '{}')) as { batch: Array<Record<string, unknown>> });
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      },
      onDroppedEvent: (reason, detail) => {
        dropped.push({ reason, detail });
      },
    },
  );
  return { tracking, batches, dropped };
}

describe('OPEND-9855 Odi & Channels Observability (P0-2 Tracking v2 + P0-3 Prometheus Metrics)', () => {
  beforeEach(() => {
    resetMetricsForTests();
  });

  it('pre-initializes studio="odi" v2 turn mirrors and all 7 channel counters with bounded label clamping', async () => {
    const before = await renderPrometheusMetrics();

    // Verify studio="odi" is pre-initialized in V2 turn mirrors.
    assert.ok(
      before.includes('opengame_turn_finished_total{surface="cloud_web",studio="odi",outcome="success",failure_code="none"} 0\n'),
      'expected zero baseline for opengame_turn_finished_total{studio="odi",outcome="success"}',
    );
    assert.ok(
      before.includes('opengame_turn_finished_total{surface="cloud_web",studio="odi",outcome="failure",failure_code="insufficient_balance"} 0\n'),
      'expected zero baseline for opengame_turn_finished_total{studio="odi",failure_code="insufficient_balance"}',
    );
    assert.ok(
      before.includes('opengame_turn_balance_reject_total{surface="cloud_web",studio="odi",fast_reject="lt_5s"} 0\n'),
      'expected zero baseline for opengame_turn_balance_reject_total{studio="odi"}',
    );

    // Verify channel zero baselines exist for key series.
    assert.ok(before.includes('opengame_channel_gateway_events_total{platform="feishu",event="connected"} 0\n'));
    assert.ok(before.includes('opengame_channel_inbound_total{platform="discord",outcome="accepted",reason="none"} 0\n'));
    assert.ok(before.includes('opengame_channel_bot_test_total{platform="slack",outcome="ok",reason="none"} 0\n'));
    assert.ok(before.includes('opengame_channel_pairing_total{platform="feishu",outcome="confirmed"} 0\n'));
    assert.ok(before.includes('opengame_channel_turnjob_terminal_total{platform="feishu",outcome="completed",failure_code="none"} 0\n'));
    assert.ok(before.includes('opengame_channel_callback_deliveries_total{platform="feishu",outcome="failed",reason="max_attempts"} 0\n'));
    assert.ok(before.includes('opengame_channel_crypto_errors_total{operation="keyring_init",reason="kek_unavailable"} 0\n'));

    // Feed adversarial high-cardinality strings into every recorder and verify strict clamping.
    const adversarialUserId = 'plain-test-user-id';
    const adversarialChannelId = 'plain-test-channel-id';
    const adversarialTraceId = 'plain-test-trace-id';

    recordChannelGatewayEvent({ platform: adversarialChannelId, event: adversarialTraceId });
    recordChannelInbound({ platform: adversarialChannelId, outcome: adversarialUserId, reason: adversarialTraceId });
    recordChannelBotTest({ platform: adversarialChannelId, outcome: adversarialUserId, reason: adversarialTraceId });
    recordChannelPairing({ platform: adversarialChannelId, outcome: adversarialTraceId });
    recordChannelTurnJobTerminal({
      platform: adversarialChannelId,
      outcome: adversarialUserId,
      failureCode: adversarialTraceId,
      durationSeconds: 12.5,
    });
    // Synthetic traffic must be ignored.
    const syntheticRecorded = recordChannelTurnJobTerminal({
      platform: 'feishu',
      outcome: 'failed',
      failureCode: 'internal_error',
      durationSeconds: 5,
      isSynthetic: true,
    });
    assert.equal(syntheticRecorded, false);
    recordChannelCallbackDelivery({ platform: adversarialChannelId, outcome: adversarialUserId, reason: adversarialTraceId });
    recordChannelCryptoError({ operation: adversarialUserId, reason: adversarialTraceId });

    const after = await renderPrometheusMetrics();
    assert.ok(!after.includes(adversarialUserId), 'Prometheus output must never leak user_id');
    assert.ok(!after.includes(adversarialChannelId), 'Prometheus output must never leak channel_id');
    assert.ok(!after.includes(adversarialTraceId), 'Prometheus output must never leak trace_id');

    assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'other', event: 'error' }), 1);
    assert.equal(await getMetricValue('opengame_channel_inbound_total', { platform: 'other', outcome: 'error', reason: 'other' }), 1);
    assert.equal(await getMetricValue('opengame_channel_bot_test_total', { platform: 'other', outcome: 'error', reason: 'other' }), 1);
    assert.equal(await getMetricValue('opengame_channel_pairing_total', { platform: 'other', outcome: 'failed' }), 1);
    assert.equal(await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'other', outcome: 'failed', failure_code: 'other' }), 1);
    assert.equal(await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'feishu', outcome: 'failed', failure_code: 'internal_error' }), 0);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'other', outcome: 'failed', reason: 'other' }), 1);
    assert.equal(await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'decrypt', reason: 'other' }), 1);

    // Verify histogram buckets match contract.
    for (const bucket of CHANNEL_TURNJOB_DURATION_BUCKETS_SECONDS) {
      assert.ok(
        after.includes(`opengame_channel_turnjob_duration_seconds_bucket{le="${bucket}",platform="other",outcome="failed"}`),
        `expected histogram bucket le="${bucket}"`,
      );
    }
  });

  it('authorizes GET /metrics on worker-channels (direct 200, proxied 403, Bearer 200) and collects Active Gauges once per scrape', async () => {
    let gatewayCollectCalls = 0;
    let turnJobCollectCalls = 0;

    const worker = startChannelsWorker({
      host: '127.0.0.1',
      port: 0,
      metricsAuthToken: 'super-secret-scrape-token-1234',
      metricsCollector: {
        getGatewayConnectedByPlatform: () => {
          gatewayCollectCalls += 1;
          return { feishu: 2, discord: 1, slack: 0 };
        },
        getTurnJobMetricsSnapshot: async () => {
          turnJobCollectCalls += 1;
          return {
            queueDepth: {
              queued: 3,
              running: 2,
              callbacks_pending: 4,
              callbacks_dlq: 1,
            },
            oldestQueuedSecondsByPlatform: { feishu: 45, discord: 12, slack: 0, other: 0 },
            oldestRunningSecondsByPlatform: { feishu: 180, discord: 0, slack: 95, other: 0 },
            heartbeatStaleCount: 1,
            oldestCallbackDueSecondsByPlatform: { feishu: 15, discord: 0, slack: 72, other: 0 },
          };
        },
      },
    });

    try {
      const { port } = await worker.ready;
      const baseUrl = `http://127.0.0.1:${port}`;

      // 1. Direct loopback scrape without proxy headers -> 200 OK.
      const directRes = await httpGet(`${baseUrl}/metrics`);
      assert.equal(directRes.status, 200);
      assert.equal(directRes.headers['content-type'], METRICS_CONTENT_TYPE);
      assert.equal(directRes.headers['cache-control'], 'no-store');
      const body = directRes.body;

      // Verify coalescing: 1 call each across all 6 gauges in one scrape.
      assert.equal(gatewayCollectCalls, 1);
      assert.equal(turnJobCollectCalls, 1);

      // Verify all 6 Active Gauges are exposed with exact values.
      assert.ok(body.includes('opengame_channel_gateway_connected{platform="feishu"} 2\n'));
      assert.ok(body.includes('opengame_channel_gateway_connected{platform="discord"} 1\n'));
      assert.ok(body.includes('opengame_channel_gateway_connected{platform="slack"} 0\n'));
      assert.ok(body.includes('opengame_channel_turnjob_queue_depth{state="queued"} 3\n'));
      assert.ok(body.includes('opengame_channel_turnjob_queue_depth{state="running"} 2\n'));
      assert.ok(body.includes('opengame_channel_turnjob_queue_depth{state="callbacks_pending"} 4\n'));
      assert.ok(body.includes('opengame_channel_turnjob_queue_depth{state="callbacks_dlq"} 1\n'));
      assert.ok(body.includes('opengame_channel_turnjob_oldest_queued_seconds{platform="feishu"} 45\n'));
      assert.ok(body.includes('opengame_channel_turnjob_oldest_running_seconds{platform="slack"} 95\n'));
      assert.ok(body.includes('opengame_channel_turnjob_heartbeat_stale_count 1\n'));
      assert.ok(body.includes('opengame_channel_callback_oldest_due_seconds{platform="slack"} 72\n'));

      // 2. Proxied external scrape without Bearer token -> 403 FORBIDDEN.
      const proxiedNoToken = await httpGet(`${baseUrl}/metrics`, {
        'x-forwarded-for': '203.0.113.42',
      });
      assert.equal(proxiedNoToken.status, 403);

      // 3. Proxied external scrape with wrong Bearer token -> 403 FORBIDDEN.
      const proxiedBadToken = await httpGet(`${baseUrl}/metrics`, {
        'x-forwarded-for': '203.0.113.42',
        authorization: 'Bearer wrong-token',
      });
      assert.equal(proxiedBadToken.status, 403);

      // 4. Proxied external scrape with valid Bearer token -> 200 OK.
      const proxiedGoodToken = await httpGet(`${baseUrl}/metrics`, {
        'x-forwarded-for': '203.0.113.42',
        authorization: 'Bearer super-secret-scrape-token-1234',
      });
      assert.equal(proxiedGoodToken.status, 200);
      assert.equal(gatewayCollectCalls, 2);
      assert.equal(turnJobCollectCalls, 2);
    } finally {
      await worker.shutdown();
    }
  });

  it('fails open on Active Gauge collector timeout/error so /metrics stays available', async () => {
    const unregister = registerChannelsMetricsCollector(
      {
        getTurnJobMetricsSnapshot: () => new Promise(() => {
          // Intentionally unresolved promise to exercise timeout guard.
        }),
      },
      { timeoutMs: 60 },
    );
    try {
      const output = await renderPrometheusMetrics();
      assert.ok(output.includes('opengame_channel_turnjob_heartbeat_stale_count'));
    } finally {
      unregister();
    }
  });

  it('computes bounded getMetricsSnapshot accurately for both in-memory and Redis CloudTurnJobPort without KEYS/SCAN', async () => {
    const nowMs = Date.now();

    // 1. In-memory port snapshot test.
    const memPort = createInMemoryCloudTurnJobPort({ jobLeaseTtlMs: 60_000 });
    const queuedJob = await memPort.submit({
      idempotencyKey: 'snap-q-1',
      workspaceId: 'ws-1',
      channelId: 'ch-1',
      payload: { kind: 'run_turn', input: { inboundContext: { platform: 'feishu' } } },
    });
    memPort.jobs.get(queuedJob.id)!.createdAt = new Date(nowMs - 150_000).toISOString();

    const runningJob = await memPort.submit({
      idempotencyKey: 'snap-r-1',
      workspaceId: 'ws-1',
      channelId: 'ch-1',
      payload: { kind: 'run_turn', input: { inboundContext: { platform: 'discord' } } },
    });
    await memPort.claimNextJob!(); // claims queuedJob first -> revert it to queued for test
    const first = memPort.jobs.get(queuedJob.id)!;
    first.status = 'queued';
    delete first.leaseExpiresAt;
    const second = memPort.jobs.get(runningJob.id)!;
    second.status = 'running';
    second.startedAt = new Date(nowMs - 400_000).toISOString();
    second.lastHeartbeatAt = new Date(nowMs - 90_000).toISOString();
    second.leaseExpiresAt = new Date(nowMs - 30_000).toISOString();

    const pendingCb = await memPort.enqueueCallback!({
      deliveryId: 'cb-pending-1',
      jobId: 'job-1',
      channelId: 'ch-1',
      platform: 'slack',
      payload: { chatId: 'c1', text: 'hi', contextMeta: { channelPlatform: 'slack' } },
    });
    memPort.callbacks.get(pendingCb.deliveryId)!.updatedAt = new Date(nowMs - 80_000).toISOString();

    await memPort.enqueueCallback!({
      deliveryId: 'cb-dlq-1',
      jobId: 'job-2',
      channelId: 'ch-1',
      platform: 'feishu',
      payload: { chatId: 'c1', text: 'hi' },
    });
    await memPort.markCallbackFailed!('cb-dlq-1', 'adapter_error', undefined, { deadLetter: true });

    await memPort.enqueueCallback!({
      deliveryId: 'cb-revoked-1',
      jobId: 'job-3',
      channelId: 'ch-1',
      platform: 'feishu',
      payload: { chatId: 'c1', text: 'hi' },
    });
    await memPort.markCallbackFailed!('cb-revoked-1', 'channel_access_revoked', undefined, { deadLetter: false });

    const memSnap = await memPort.getMetricsSnapshot!({ nowMs, heartbeatStaleMs: 45_000 });
    assert.equal(memSnap.queueDepth.queued, 1);
    assert.equal(memSnap.queueDepth.running, 1);
    assert.equal(memSnap.queueDepth.callbacks_pending, 1);
    assert.equal(memSnap.queueDepth.callbacks_dlq, 1);
    assert.equal(Math.round(memSnap.oldestQueuedSecondsByPlatform.feishu ?? 0), 150);
    assert.equal(Math.round(memSnap.oldestRunningSecondsByPlatform.discord ?? 0), 400);
    assert.equal(memSnap.heartbeatStaleCount, 1);
    assert.equal(Math.round(memSnap.oldestCallbackDueSecondsByPlatform.slack ?? 0), 80);

    // 2. Redis port bounded snapshot test (verifies zero KEYS/SCAN calls).
    const calledCommands: string[] = [];
    const redisStub = {
      status: 'ready',
      async llen(key: string) {
        calledCommands.push('llen');
        if (key === TURN_JOB_REDIS_KEYS.JOB_QUEUE_KEY) return 1;
        if (key === TURN_JOB_REDIS_KEYS.JOB_PROCESSING_KEY) return 1;
        return 0;
      },
      async lrange(key: string) {
        calledCommands.push('lrange');
        if (key === TURN_JOB_REDIS_KEYS.JOB_QUEUE_KEY) return ['r-queued-1'];
        if (key === TURN_JOB_REDIS_KEYS.JOB_PROCESSING_KEY) return ['r-running-1'];
        return [];
      },
      async zcard(key: string) {
        calledCommands.push('zcard');
        if (key === TURN_JOB_REDIS_KEYS.CB_DUE_KEY) return 1;
        if (key === TURN_JOB_REDIS_KEYS.CB_DLQ_KEY) return 2;
        return 0;
      },
      async zremrangebyscore() {
        calledCommands.push('zremrangebyscore');
        return 0;
      },
      async zrangebyscore(key: string) {
        calledCommands.push('zrangebyscore');
        if (key === TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY) return ['r-running-1'];
        if (key === TURN_JOB_REDIS_KEYS.CB_DUE_KEY) return ['r-cb-1'];
        return [];
      },
      async hgetall(key: string) {
        calledCommands.push('hgetall');
        if (key === `${TURN_JOB_REDIS_KEYS.JOB_PREFIX}r-queued-1`) {
          return {
            id: 'r-queued-1',
            status: 'queued',
            createdAt: new Date(nowMs - 200_000).toISOString(),
            lastHeartbeatAt: new Date(nowMs - 200_000).toISOString(),
            payload: JSON.stringify({ kind: 'run_turn', input: { inboundContext: { platform: 'feishu' } } }),
          };
        }
        if (key === `${TURN_JOB_REDIS_KEYS.JOB_PREFIX}r-running-1`) {
          return {
            id: 'r-running-1',
            status: 'running',
            startedAt: new Date(nowMs - 300_000).toISOString(),
            lastHeartbeatAt: new Date(nowMs - 100_000).toISOString(),
            leaseExpiresAt: new Date(nowMs - 10_000).toISOString(),
            payload: JSON.stringify({ kind: 'run_turn', input: { inboundContext: { platform: 'slack' } } }),
          };
        }
        if (key === `${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}r-cb-1`) {
          return {
            deliveryId: 'r-cb-1',
            jobId: 'r-running-1',
            channelId: 'ch-1',
            status: 'pending',
            attempts: '1',
            nextAttemptAtMs: String(nowMs - 70_000),
            updatedAt: new Date(nowMs - 90_000).toISOString(),
            payload: JSON.stringify({ chatId: 'c1', contextMeta: { channelPlatform: 'discord' } }),
          };
        }
        return {};
      },
    } as unknown as Redis;

    const redisPort = createRedisCloudTurnJobPort(redisStub);
    const redisSnap = await redisPort.getMetricsSnapshot!({ nowMs, heartbeatStaleMs: 45_000 });
    assert.equal(redisSnap.queueDepth.queued, 1);
    assert.equal(redisSnap.queueDepth.running, 1);
    assert.equal(redisSnap.queueDepth.callbacks_pending, 1);
    assert.equal(redisSnap.queueDepth.callbacks_dlq, 2);
    assert.equal(Math.round(redisSnap.oldestQueuedSecondsByPlatform.feishu ?? 0), 200);
    assert.equal(Math.round(redisSnap.oldestRunningSecondsByPlatform.slack ?? 0), 300);
    assert.equal(redisSnap.heartbeatStaleCount, 1);
    assert.equal(Math.round(redisSnap.oldestCallbackDueSecondsByPlatform.discord ?? 0), 70);
    assert.ok(!calledCommands.includes('keys') && !calledCommands.includes('scan'));
  });

  it('records crypto error counters on missing KEK, unknown key version, invalid payload, and decrypt auth failure', async () => {
    assert.throws(() => validateChannelsWorkerEncryptionKey({}));
    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'keyring_init', reason: 'kek_unavailable' }),
      1,
    );

    const noKeyCipher = new ChannelCredentialCipher({
      AUTH_MODE: 'oidc',
      ALLOW_INSECURE_DEV_AUTH: false,
      NODE_ENV: 'production',
    });
    const scope = { workspaceId: 'ws-1', ownerId: 'owner-1', channelId: 'ch-1' };
    assert.throws(() => noKeyCipher.seal(scope, { botToken: 'secret' }));
    assert.throws(() => noKeyCipher.open(scope, { keyVersion: 1, encrypted: 'v1:AAAA' }));
    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'encrypt', reason: 'kek_unavailable' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'decrypt', reason: 'kek_unavailable' }),
      1,
    );

    const validCipher = new ChannelCredentialCipher({
      AUTH_MODE: 'oidc',
      ALLOW_INSECURE_DEV_AUTH: false,
      NODE_ENV: 'production',
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:0123456789abcdef0123456789abcdef',
    });
    assert.throws(() => validCipher.open(scope, { keyVersion: 1, encrypted: 'not valid envelope!!' }));
    assert.throws(() => validCipher.open(scope, { keyVersion: 9, encrypted: 'v9:QUFBQQ==' }));
    const sealed = validCipher.seal(scope, { botToken: 'xoxb-real' });
    assert.throws(() => validCipher.open({ ...scope, channelId: 'ch-other' }, sealed));

    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'decrypt', reason: 'invalid_payload' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'decrypt', reason: 'unknown_key_version' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_channel_crypto_errors_total', { operation: 'decrypt', reason: 'decrypt_failed' }),
      1,
    );
  });

  it('tracks Odi Web and external channel turns with studio="odi", mirrors to Prometheus, and enforces NS-1 anti-pollution', async () => {
    const { tracking, batches, dropped } = createTestCloudTracking();
    const owner: PersonalAgentOwner = {
      workspaceId: 'ws-odi-1',
      ownerId: 'user-odi-1',
      appUserId: 'amr-user-odi-1',
      externalWorkspaceId: 'amr-ws-odi-1',
      workspaceType: 'personal',
    };

    let brainMode: 'ok' | 'balance' | 'daily_limit' = 'ok';
    const brain: PersonalAgentBrainPort = {
      runTurn: async () => {
        if (brainMode === 'balance') {
          throw new CloudError('QUOTA_EXCEEDED', 'Insufficient credits', {
            status: 402,
            details: {
              billingGate: 'amr_preflight',
              billingCode: 'insufficient_balance',
              errorCode: 'BILLING_INSUFFICIENT_CREDITS',
              httpStatus: 402,
            },
          });
        }
        if (brainMode === 'daily_limit') {
          throw new CloudError('QUOTA_EXCEEDED', 'Daily limit exceeded', {
            status: 422,
            details: {
              billingGate: 'amr_preflight',
              billingCode: 'usage_limit_exceeded',
              errorCode: 'BILLING_DAILY_LIMIT_EXCEEDED',
              httpStatus: 422,
            },
          });
        }
        return { text: 'Hello from Odi!' };
      },
    };

    const runtime = createPersonalAgentRuntime({
      store: createInMemoryPersonalAgentStore(),
      sessions: createNoopSessionsPort(),
      publicOrigin: 'https://cloud.opendesign.local',
      brain,
      cloudMode: true,
      schedulerSupported: false,
      cloudTracking: tracking,
    });

    // 1. Odi Web success turn -> studio='odi', surface='cloud_web', outcome='success'.
    await runtime.handleTurn(owner, { text: 'Hi Odi' }, { kind: 'web' }, { requestId: 'odi-web-ok-1' });

    // 2. Odi Web insufficient balance -> failure_code='insufficient_balance' + fast balance reject mirror.
    brainMode = 'balance';
    await assert.rejects(() =>
      runtime.handleTurn(owner, { text: 'Run task' }, { kind: 'web' }, { requestId: 'odi-web-bal-1' }),
    );

    // 3. Odi Web daily limit -> failure_code='policy_blocked', failure_category='policy'.
    brainMode = 'daily_limit';
    await assert.rejects(() =>
      runtime.handleTurn(owner, { text: 'Run another' }, { kind: 'web' }, { requestId: 'odi-web-lim-1' }),
    );

    // 4. NS-1 anti-pollution: pre-turn rejections (pairing_required, attachment_unsupported, access_denied)
    // must increment Prometheus inbound/pairing counters ONLY and NEVER emit turn_finished!
    const channel = makeChannel({
      id: '22222222-2222-4222-8222-222222222222',
      platform: 'feishu',
      config: normalizeChannelConfig('feishu', { accessPolicy: 'pairing', allowedSenders: ['sender-allowed'] }),
    });
    const chStore = createMinimalChannelStore([channel]);
    const coordinator = createLocalChannelCoordinator();
    const dummyRunner: ChannelSuperAgentRunner = {
      runTurn: async () => ({ chatId: 'chat-direct-1', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'chat-direct-1', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
      getChat: async () => null,
    };
    const router = createChannelRouter({
      store: chStore,
      coordinator,
      runner: dummyRunner,
      authorizeActor: async () => ({ allowed: false, reason: 'workspace_write_forbidden' }),
      publicOrigin: 'https://cloud.opendesign.local',
      cloudTracking: tracking,
    });
    const fakeAdapter = {
      platform: 'feishu' as const,
      testConnection: async () => ({ ok: true }),
      sendMessage: async () => ({ messageId: 'm-out' }),
    };

    const baseEvt = (overrides: Partial<InboundChannelEvent>): InboundChannelEvent => ({
      channelId: channel.id,
      platform: 'feishu',
      eventId: `ev-${Math.random().toString(36).slice(2)}`,
      chatId: 'chat-ext-1',
      threadKey: 'thread-1',
      senderId: 'sender-allowed',
      chatType: 'dm',
      isMentioned: true,
      text: 'hello',
      ...overrides,
    });

    // Pairing required rejection
    await router.handleInbound(channel, baseEvt({ senderId: 'sender-unpaired' }), { adapter: fakeAdapter });
    // Unsupported attachment rejection
    await router.handleInbound(
      channel,
      baseEvt({ contextMeta: { nonTextAttachment: true, syntheticAttachmentPlaceholder: true }, text: '' }),
      { adapter: fakeAdapter },
    );
    // Access denied rejection
    await router.handleInbound(channel, baseEvt({ senderId: 'sender-allowed' }), { adapter: fakeAdapter });

    // 5. External channel turn-job completion + timeout via TurnJobConsumerHandler.
    // - `pa_start_async` and `run_turn` each emit a single Odi `turn_finished`.
    // - Nested Super Agent turn tracking is suppressed under the channel_job scope.
    // - `TURN_POLL_TIMEOUT` emits `turn_finished(outcome='failure', failure_code='timeout')`.
    const turnJobs = createInMemoryCloudTurnJobPort();
    const completedDirectJob = await turnJobs.submit({
      idempotencyKey: 'bridge-direct-ok-1',
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      originSenderId: 'sender-allowed',
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: channel.workspaceId, ownerId: channel.ownerId, appUserId: 'amr-ch-user-1' },
        input: {
          channelId: channel.id,
          title: 'Feishu direct build',
          text: 'build a card',
          requestId: 'req-bridge-direct-ok-1',
          inboundContext: {
            platform: 'feishu',
            chatId: 'c1',
            threadKey: 't1',
            senderId: 'sender-allowed',
            chatType: 'dm',
          },
        },
      },
    });
    const completedPaAsyncJob = await turnJobs.submit({
      idempotencyKey: 'bridge-pa-ok-1',
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      originSenderId: 'sender-allowed',
      payload: {
        kind: 'pa_start_async',
        owner: { workspaceId: channel.workspaceId, ownerId: channel.ownerId, appUserId: 'amr-ch-user-1' },
        input: {
          channelId: channel.id,
          title: 'Feishu Odi build',
          text: 'build an Odi card',
          requestId: 'req-bridge-pa-ok-1',
          inboundContext: {
            platform: 'feishu',
            chatId: 'c1b',
            threadKey: 't1b',
            senderId: 'sender-allowed',
            chatType: 'dm',
          },
        },
      },
    });
    const timeoutJob = await turnJobs.submit({
      idempotencyKey: 'bridge-to-1',
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      originSenderId: 'sender-allowed',
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: channel.workspaceId, ownerId: channel.ownerId, appUserId: 'amr-ch-user-1' },
        input: {
          channelId: channel.id,
          title: 'Discord timeout',
          text: 'slow task',
          requestId: 'req-bridge-to-1',
          inboundContext: {
            platform: 'discord',
            chatId: 'c2',
            threadKey: 't2',
            senderId: 'sender-allowed',
            chatType: 'dm',
          },
        },
      },
    });

    let runnerShouldTimeout = false;
    const consumer = createTurnJobConsumerHandler({
      turnJobs,
      routerDeps: {
        store: chStore,
        coordinator,
        runner: dummyRunner,
        publicOrigin: 'https://cloud.opendesign.local',
      },
      runner: {
        ...dummyRunner,
        runTurn: async () => {
          if (runnerShouldTimeout) {
            throw new CloudError('TIMEOUT', 'Turn poll deadline reached', {
              status: 504,
              details: { errorCode: 'TURN_POLL_TIMEOUT', chatId: 'sa-timeout-1' },
            });
          }
          return { chatId: 'sa-ok-1', state: 'idle', assistantText: 'All set!', artifacts: [], approvals: [] };
        },
      },
      sessions: createNoopSessionsPort(),
      cloudTracking: tracking,
    });

    await consumer((await turnJobs.claimNextJob!()) ?? completedDirectJob);
    await consumer((await turnJobs.claimNextJob!()) ?? completedPaAsyncJob);
    runnerShouldTimeout = true;
    await consumer((await turnJobs.claimNextJob!()) ?? timeoutJob);

    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(dropped.length, 0, `unexpected dropped tracking v2 events: ${JSON.stringify(dropped)}`);
    const events = batches.flatMap((b) => b.batch).map((item) => item.properties as Record<string, unknown>);
    assert.equal(
      events.length,
      6,
      'expected exactly 6 turn_finished events (3 Odi Web + 1 run_turn + 1 pa_start_async + 1 timeout; 0 pre-turn rejections)',
    );
    for (const ev of events) {
      assert.equal(ev.event_name, 'turn_finished');
      assert.equal(ev.studio, 'odi');
      assert.equal(ev.surface, 'cloud_web');
    }

    // Verify Prometheus mirrors match emitted v2 turns.
    assert.equal(
      await getMetricValue('opengame_turn_finished_total', { surface: 'cloud_web', studio: 'odi', outcome: 'success', failure_code: 'none' }),
      3,
    );
    assert.equal(
      await getMetricValue('opengame_turn_finished_total', { surface: 'cloud_web', studio: 'odi', outcome: 'failure', failure_code: 'insufficient_balance' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_turn_balance_reject_total', { surface: 'cloud_web', studio: 'odi', fast_reject: 'lt_5s' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_turn_finished_total', { surface: 'cloud_web', studio: 'odi', outcome: 'failure', failure_code: 'policy_blocked' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_turn_finished_total', { surface: 'cloud_web', studio: 'odi', outcome: 'failure', failure_code: 'timeout' }),
      1,
    );

    // Verify channel inbound / pairing / turnjob counters (run_turn + pa_start_async = 2 completed on feishu).
    assert.equal(await getMetricValue('opengame_channel_inbound_total', { platform: 'feishu', outcome: 'rejected', reason: 'pairing_required' }), 1);
    assert.equal(await getMetricValue('opengame_channel_pairing_total', { platform: 'feishu', outcome: 'requested' }), 1);
    assert.equal(await getMetricValue('opengame_channel_inbound_total', { platform: 'feishu', outcome: 'rejected', reason: 'attachment_unsupported' }), 1);
    assert.equal(await getMetricValue('opengame_channel_inbound_total', { platform: 'feishu', outcome: 'unauthorized', reason: 'access_denied' }), 1);
    assert.equal(await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'feishu', outcome: 'completed', failure_code: 'none' }), 2);
    assert.equal(await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'discord', outcome: 'timeout', failure_code: 'timeout' }), 1);
  });

  it('prevents double-emission on sync direct router turns and Odi post-dispatch fallback/fatal throws (P0-1)', async () => {
    const { tracking, batches, dropped } = createTestCloudTracking();
    const channel = makeChannel({
      id: '44444444-4444-4444-8444-444444444444',
      platform: 'feishu',
      config: normalizeChannelConfig('feishu', {
        accessPolicy: 'open',
        routingMode: 'direct_session',
      }),
    });
    const chStore = createMinimalChannelStore([channel]);
    const coordinator = createLocalChannelCoordinator();
    const syncRunner: ChannelSuperAgentRunner = {
      runTurn: async () => ({
        chatId: 'sa-sync-1',
        state: 'idle',
        assistantText: 'Direct settled by Super Agent',
        artifacts: [],
        approvals: [],
      }),
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'sa-sync-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async () => null,
    };
    const router = createChannelRouter({
      store: chStore,
      coordinator,
      runner: syncRunner,
      publicOrigin: 'https://cloud.opendesign.local',
      cloudTracking: tracking,
    });
    const fakeAdapter = {
      platform: 'feishu' as const,
      testConnection: async () => ({ ok: true }),
      sendMessage: async () => ({ messageId: 'm-sync' }),
    };

    // 1. Synchronous direct channel turn settled by runner -> exactly 1 router-owned turn_finished.
    await router.handleInbound(
      channel,
      {
        channelId: channel.id,
        platform: 'feishu',
        eventId: 'ev-sync-direct-1',
        chatId: 'chat-sync-1',
        threadKey: 'thread-sync-1',
        senderId: 'sender-open',
        chatType: 'dm',
        isMentioned: true,
        text: 'build me a landing page',
      },
      { adapter: fakeAdapter },
    );

    // 2. Odi cloud channel turn dispatches pa_start_async then fails non-fatally ->
    // fallback outcome sets dispatchedBackground: true and emits 0 turn_finished (bridge owns it).
    const owner: PersonalAgentOwner = {
      workspaceId: channel.workspaceId,
      ownerId: channel.ownerId,
      appUserId: 'amr-u-postdispatch',
    };
    const asyncSessions: PersonalAgentSessionsPort = {
      ...createNoopSessionsPort(),
      startAsyncSession: async () => ({ chatId: 'sa-bg-1', state: 'running' }),
    };
    let brainThrowKind: 'non_fatal' | 'fatal' = 'non_fatal';
    const postDispatchBrain: PersonalAgentBrainPort = {
      runTurn: async (req) => {
        await req.executeTool('sessions_dispatch', { mode: 'new', prompt: 'build game', title: 'Game' });
        if (brainThrowKind === 'fatal') {
          throw new CloudError('SERVICE_UNAVAILABLE', 'Upstream failed after dispatch', { status: 503 });
        }
        throw new Error('Transient parse failure after worker dispatch');
      },
    };
    const odiRuntime = createPersonalAgentRuntime({
      store: createInMemoryPersonalAgentStore(),
      sessions: asyncSessions,
      publicOrigin: 'https://cloud.opendesign.local',
      brain: postDispatchBrain,
      cloudMode: true,
      schedulerSupported: false,
      cloudTracking: tracking,
    });

    const fallbackRes = await odiRuntime.handleTurn(
      owner,
      { text: 'Build a game' },
      { kind: 'channel', platform: 'feishu', channelId: channel.id },
      { waitForResult: false, requestId: 'odi-ch-nonfatal-1' },
    );
    assert.equal(fallbackRes.dispatchedBackground, true);

    // 3. Odi cloud channel turn dispatches worker then throws fatal CloudError ->
    // catch block skips turn_finished because bridge owns the dispatched async job.
    brainThrowKind = 'fatal';
    await assert.rejects(() =>
      odiRuntime.handleTurn(
        owner,
        { text: 'Build another game' },
        { kind: 'channel', platform: 'feishu', channelId: channel.id },
        { waitForResult: false, requestId: 'odi-ch-fatal-1' },
      ),
    );

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(dropped.length, 0);
    const events = batches.flatMap((b) => b.batch).map((item) => item.properties as Record<string, unknown>);
    assert.equal(
      events.length,
      1,
      'sync direct turn emits exactly one turn_finished; post-dispatch channel throws emit none while the durable job owns settlement',
    );
    assert.equal(events[0]?.event_name, 'turn_finished');
    assert.equal(events[0]?.studio, 'odi');
    assert.equal(events[0]?.outcome, 'success');
  });

  it('emits exactly one studio="odi" turn_finished for CloudBridge-backed channel turns across success, post-start error, and TURN_POLL_TIMEOUT', async () => {
    const { tracking, batches, dropped } = createTestCloudTracking();
    const channel = makeChannel({
      id: '77777777-7777-4777-8777-777777777777',
      workspaceId: '11111111-1111-4111-8111-111111111111',
      ownerId: '22222222-2222-4222-8222-222222222222',
      platform: 'feishu',
      config: normalizeChannelConfig('feishu', { accessPolicy: 'open' }),
    });
    const chStore = createMinimalChannelStore([channel]);
    const owner = {
      workspaceId: channel.workspaceId,
      ownerId: channel.ownerId,
      appUserId: 'amr-bridge-owner-1',
    };
    const baseActor: CloudTrackingBridgeActor = {
      accountId: 'amr-bridge-owner-1',
      externalWorkspaceId: 'amr-ws-bridge-1',
      workspaceType: 'personal',
      email: 'bridge-owner@example.test',
      caller: 'user',
    };
    const directory = '/tmp/opengame-odi-channel-turn-tracking';
    const hooks: CloudTrackingBridgeHooks = {
      onWorkCreated() {},
      onWorkUsableReached() {},
      onTurnStarted() {
        return Promise.resolve({ isWorkUsableBeforeTurn: false });
      },
      onTurnFinished(actor, event) {
        const studio = actor.studio ?? event.studio;
        tracking.trackTurnFinished(
          {
            accountId: actor.accountId,
            workspaceId: actor.externalWorkspaceId,
            workspaceType: actor.workspaceType,
            email: actor.email ?? null,
            studio,
            workType: event.workType,
            surface: 'cloud_web',
            traceId: event.traceId ?? actor.traceId ?? event.turnId,
          },
          {
            turn_id: event.turnId,
            chat_id: event.chatId,
            turn_index: event.turnIndex,
            outcome: event.outcome,
            ...(event.failureStage ? { failure_stage: event.failureStage } : {}),
            ...(event.failureCode ? { failure_code: event.failureCode } : {}),
            ...(event.failureCategory ? { failure_category: event.failureCategory } : {}),
            is_work_modified: event.isWorkModified,
            is_usable_after_turn: event.isUsableAfterTurn,
            is_work_usable_before_turn: event.isWorkUsableBeforeTurn,
            duration_ms: event.durationMs,
            tool_call_count: event.toolCallCount,
            tool_failure_count: event.toolFailureCount,
            attachment_count: event.attachmentCount,
            ...(event.modelId ? { model_id: event.modelId } : {}),
          },
          event.occurredAt ? { occurredAt: event.occurredAt } : undefined,
        );
      },
      onFeedbackSubmitted() {},
    };
    installCloudTrackingBridgeHooks(hooks);

    type Scenario = {
      name: string;
      kind: 'run_turn' | 'pa_start_async';
      behavior: 'success' | 'post_start_error' | 'timeout';
    };
    const scenarios: Scenario[] = [
      { name: 'run-turn-success', kind: 'run_turn', behavior: 'success' },
      { name: 'pa-start-success', kind: 'pa_start_async', behavior: 'success' },
      { name: 'run-turn-post-start-error', kind: 'run_turn', behavior: 'post_start_error' },
      { name: 'pa-start-timeout', kind: 'pa_start_async', behavior: 'timeout' },
    ];
    let activeBehavior: Scenario['behavior'] = 'success';
    let capturedSuperAgentActor: CloudTrackingBridgeActor | undefined;
    const readCapturedSuperAgentActor = () => capturedSuperAgentActor;

    const manager = {
      start: async () => { throw new Error('unexpected start'); },
      createAndStart: async (meta: { title: string; requestId?: string }) => {
        capturedSuperAgentActor = getCloudTrackingBridge(directory)?.actor;
        return {
          id: `chat-${activeBehavior}-${meta.requestId ?? 'req'}`,
          title: meta.title,
          state: 'running' as const,
          messages: [],
          artifacts: [],
          approvals: [],
          updatedAt: new Date().toISOString(),
        };
      },
      get: async (chatId: string) => {
        if (activeBehavior === 'post_start_error') throw new Error('poll backend unavailable');
        if (activeBehavior === 'timeout') {
          return {
            id: chatId,
            title: 'Slow',
            state: 'running' as const,
            messages: [],
            artifacts: [],
            approvals: [],
            updatedAt: new Date().toISOString(),
          };
        }
        return {
          id: chatId,
          title: 'Done',
          state: 'idle' as const,
          messages: [{ role: 'assistant' as const, text: 'Done' }],
          artifacts: [],
          approvals: [],
          updatedAt: new Date().toISOString(),
        };
      },
      list: async () => [],
      saveUploadedFile: async () => ({ id: 'upload-1' }),
      stop: async () => {},
      answer: async () => ({}),
      update: async () => ({}),
    };

    const bridge = createCloudChannelBridgeMethods({
      isClosing: () => false,
      resolveOwnerSessionContext: async () => ({
        directory,
        manager: manager as never,
        createRuntime: () => ({}),
      }),
      ensureOwnerTrackingActor: async () => baseActor,
      runWithTrackingActor: (actor, dir, fn) => runWithCloudTrackingActor(actor, dir, fn),
      digestChat: () => 'digest',
      pollTimeoutMs: 35,
      pollIntervalMs: 10,
    });
    const adapters = createCloudChannelAdapters({
      cloudBridgeEnabled: true,
      loadBridge: async () => bridge,
      resolveChannelSession: () => undefined,
      resolveTrackingActor: async () => baseActor,
      authStore: {
        findMembership: async () => ({ role: 'owner' } as never),
      },
      authMode: 'oidc',
      assets: { openAssetVersionFile: async () => { throw new Error('unused'); } },
      publishApprovals: { require: async () => null },
      appOrigin: 'https://cloud.example.test',
    });
    const turnJobs = createInMemoryCloudTurnJobPort();
    const consumer = createTurnJobConsumerHandler({
      turnJobs,
      routerDeps: {
        store: chStore,
        coordinator: createLocalChannelCoordinator(),
        runner: adapters.channelRunner,
        publicOrigin: 'https://cloud.example.test',
      },
      runner: adapters.channelRunner,
      sessions: adapters.personalAgentSessions,
      cloudTracking: tracking,
      resolveTrackingActor: async () => ({
        accountId: baseActor.accountId,
        workspaceId: baseActor.externalWorkspaceId,
        workspaceType: baseActor.workspaceType,
        email: baseActor.email ?? null,
      }),
    });

    let superAgentFinishes = 0;
    try {
      for (const scenario of scenarios) {
        activeBehavior = scenario.behavior;
        capturedSuperAgentActor = undefined;
        const inboundContext = {
          platform: 'feishu' as const,
          chatId: `ext-${scenario.name}`,
          threadKey: `thread-${scenario.name}`,
          senderId: 'sender-open',
          chatType: 'dm' as const,
        };
        const job = await turnJobs.submit({
          idempotencyKey: `bridge-own-${scenario.name}`,
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          originSenderId: 'sender-open',
          payload: scenario.kind === 'run_turn'
            ? {
                kind: 'run_turn',
                owner,
                input: {
                  channelId: channel.id,
                  title: `Run ${scenario.name}`,
                  text: 'build a landing page',
                  requestId: `req-${scenario.name}`,
                  inboundContext,
                },
              }
            : {
                kind: 'pa_start_async',
                owner,
                input: {
                  channelId: channel.id,
                  title: `Async ${scenario.name}`,
                  text: 'build a landing page',
                  requestId: `req-${scenario.name}`,
                  inboundContext,
                },
              },
        });
        await consumer((await turnJobs.claimNextJob!()) ?? job);

        const superAgentActor = readCapturedSuperAgentActor();
        assert.ok(superAgentActor, `expected Super Agent to start for ${scenario.name}`);
        assert.equal(superAgentActor.studio, 'odi');
        assert.equal(
          superAgentActor.suppressTurnFinished,
          true,
          `expected nested Super Agent turn_finished suppression for ${scenario.name}`,
        );

        // The nested Super Agent finish may arrive after bridge settlement (e.g. after TURN_POLL_TIMEOUT).
        // gateway/super-agent.ts skips onTurnFinished when suppressTurnFinished is set.
        if (!superAgentActor.suppressTurnFinished) {
          superAgentFinishes += 1;
          await hooks.onTurnFinished(superAgentActor, {
            turnId: `sa-${scenario.name}`,
            chatId: `sa-chat-${scenario.name}`,
            workType: 'none',
            studio: superAgentActor.studio ?? 'super_agent',
            turnIndex: 1,
            outcome: scenario.behavior === 'success' ? 'success' : 'failure',
            isWorkModified: false,
            isUsableAfterTurn: false,
            isWorkUsableBeforeTurn: false,
            durationMs: 5,
            toolCallCount: 0,
            toolFailureCount: 0,
            toolSequence: [],
            attachmentCount: 0,
            attachmentKinds: [],
            occurredAt: new Date(),
          });
        }
      }
      assert.equal(superAgentFinishes, 0);
      assert.equal(
        getCloudTrackingBridge(directory),
        null,
        'channel turn tracking overrides must not leak into the directory actor cache',
      );
    } finally {
      installCloudTrackingBridgeHooks(null);
      clearCloudTrackingActorCacheForTests();
      await tracking.shutdown({ timeoutMs: 2000 });
    }

    assert.equal(dropped.length, 0, `unexpected dropped tracking v2 events: ${JSON.stringify(dropped)}`);
    const events = batches.flatMap((b) => b.batch).map((item) => item.properties as Record<string, unknown>);
    assert.equal(events.length, 4, 'expected exactly one turn_finished per CloudBridge-backed channel turn');
    for (const event of events) {
      assert.equal(event.event_name, 'turn_finished');
      assert.equal(event.studio, 'odi');
      assert.equal(event.surface, 'cloud_web');
    }
    assert.equal(events.filter((event) => event.outcome === 'success').length, 2);
    assert.equal(events.filter((event) => event.outcome === 'failure' && event.failure_code === 'internal_error').length, 1);
    assert.equal(events.filter((event) => event.outcome === 'failure' && event.failure_code === 'timeout').length, 1);
    assert.equal(
      await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'feishu', outcome: 'completed', failure_code: 'none' }),
      2,
    );
    assert.equal(
      await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'feishu', outcome: 'failed', failure_code: 'internal_error' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'feishu', outcome: 'timeout', failure_code: 'timeout' }),
      1,
    );
  });

  it('classifies 409 CHAT_BUSY and 403 authz errors as policy/user rejections without polluting NS-1 or ch-turnjob-fail-rate (P1-2)', async () => {
    const busyErr = new CloudError('PROJECT_AGENT_ACTIVE', 'This task is still running.', {
      status: 409,
      applied: false,
      details: { errorCode: 'CHAT_BUSY', chatId: 'chat-busy-1', state: 'running' },
    });
    assert.equal(isExpectedPreTurnRejectionError(busyErr, { platform: 'feishu' }), true);
    assert.deepEqual(classifyChannelTurnJobFailure(busyErr, { platform: 'feishu' }), {
      outcome: 'failed',
      failureCode: 'policy_blocked',
      errorCode: 'CONCURRENCY_LIMITED',
    });
    const busyV2 = classifyOdiOrChannelTurnFailure(busyErr, { platform: 'feishu' });
    assert.equal(busyV2.code, 'rate_limited');
    assert.equal(busyV2.category, 'user');

    const writeForbiddenErr = new CloudError('FORBIDDEN', 'Workspace write forbidden', {
      status: 403,
      details: { errorCode: 'WORKSPACE_WRITE_FORBIDDEN' },
    });
    assert.equal(isExpectedPreTurnRejectionError(writeForbiddenErr), true);
    assert.deepEqual(classifyOdiOrChannelTurnFailure(writeForbiddenErr), {
      stage: 'model',
      code: 'policy_blocked',
      category: 'policy',
      errorCode: 'WORKSPACE_WRITE_FORBIDDEN',
    });

    const deployOwnerErr = new CloudError('FORBIDDEN', 'Only owner can deploy', {
      status: 403,
      details: { errorCode: 'DEPLOY_OWNER_ONLY' },
    });
    assert.equal(isExpectedPreTurnRejectionError(deployOwnerErr), true);
    assert.deepEqual(classifyOdiOrChannelTurnFailure(deployOwnerErr), {
      stage: 'model',
      code: 'policy_blocked',
      category: 'policy',
      errorCode: 'DEPLOY_OWNER_ONLY',
    });

    // End-to-end consumer check: 409 CHAT_BUSY records policy_blocked (excluded by ch-turnjob-fail-rate)
    // and emits 0 turn_finished events.
    const { tracking, batches } = createTestCloudTracking();
    const channel = makeChannel({
      id: '55555555-5555-4555-8555-555555555555',
      platform: 'slack',
      config: normalizeChannelConfig('slack', { accessPolicy: 'open' }),
    });
    const chStore = createMinimalChannelStore([channel]);
    const turnJobs = createInMemoryCloudTurnJobPort();
    const job = await turnJobs.submit({
      idempotencyKey: 'busy-job-1',
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: channel.workspaceId, ownerId: channel.ownerId, appUserId: 'amr-u-busy' },
        input: {
          channelId: channel.id,
          title: 'Busy follow-up',
          text: 'another prompt',
          requestId: 'req-busy-1',
          inboundContext: {
            platform: 'slack',
            chatId: 'c-busy',
            threadKey: 't-busy',
            senderId: 'u-busy',
            chatType: 'dm',
          },
        },
      },
    });
    const consumer = createTurnJobConsumerHandler({
      turnJobs,
      routerDeps: {
        store: chStore,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => { throw busyErr; },
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      },
      runner: {
        runTurn: async () => { throw busyErr; },
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        getChat: async () => null,
      },
      sessions: createNoopSessionsPort(),
      cloudTracking: tracking,
    });
    await consumer((await turnJobs.claimNextJob!()) ?? job);
    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(batches.flatMap((b) => b.batch).length, 0, '409 CHAT_BUSY must not emit turn_finished');
    assert.equal(
      await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'slack', outcome: 'failed', failure_code: 'policy_blocked' }),
      1,
    );
    assert.equal(
      await getMetricValue('opengame_channel_turnjob_terminal_total', { platform: 'slack', outcome: 'failed', failure_code: 'internal_error' }),
      0,
    );
  });

  it('persists Redis callback platform, records crash-reclaim DLQ exhaustion, and prevents stale-lease double-counting (P1-3)', async () => {
    // 1. Redis CB_ENQUEUE_LUA persists platform + CB_CLAIM_LUA returns failed hash on crash exhaustion ->
    // claimPendingCallbacks records CB_DLQ_KEY + max_attempts metric.
    const hashes = new Map<string, Map<string, string>>();
    const zsets = new Map<string, Map<string, number>>();
    const redisMock = {
      status: 'ready',
      async hgetall(key: string) {
        const h = hashes.get(key);
        return h ? Object.fromEntries(h.entries()) : {};
      },
      async zadd(key: string, score: number, member: string) {
        const z = zsets.get(key) ?? new Map<string, number>();
        z.set(member, score);
        zsets.set(key, z);
        return 1;
      },
      async zremrangebyscore() {
        return 0;
      },
      async expire() {
        return 1;
      },
      async zcard(key: string) {
        return zsets.get(key)?.size ?? 0;
      },
      async zrangebyscore(key: string, _min: string | number, max: string | number) {
        const z = zsets.get(key);
        if (!z) return [];
        return [...z.entries()]
          .filter(([, score]) => score <= Number(max))
          .sort((a, b) => a[1] - b[1])
          .map(([member]) => member);
      },
      async eval(script: string, numKeys: number, ...rest: (string | number)[]) {
        const keys = rest.slice(0, numKeys).map(String);
        const argv = rest.slice(numKeys).map(String);
        const toFlat = (h: Map<string, string>) => {
          const out: string[] = [];
          for (const [k, v] of h.entries()) out.push(k, v);
          return out;
        };
        if (script.includes('-- CB_ENQUEUE_LUA')) {
          const [itemKey, dueKey] = keys as [string, string];
          const [deliveryId, jobId, channelId, originSenderId, maxAttempts, nowMsRaw, nowIso, payloadJson, _ttl, platform] = argv;
          const h = new Map<string, string>([
            ['deliveryId', deliveryId!],
            ['jobId', jobId!],
            ['channelId', channelId!],
            ['status', 'pending'],
            ['attempts', '0'],
            ['maxAttempts', maxAttempts!],
            ['payload', payloadJson!],
            ['updatedAt', nowIso!],
          ]);
          if (originSenderId) h.set('originSenderId', originSenderId);
          if (platform) h.set('platform', platform);
          hashes.set(itemKey, h);
          const z = zsets.get(dueKey) ?? new Map<string, number>();
          z.set(deliveryId!, Number(nowMsRaw));
          zsets.set(dueKey, z);
          return toFlat(h);
        }
        if (script.includes('-- CB_CLAIM_LUA')) {
          const [itemKey, dueKey] = keys as [string, string];
          const [deliveryId, nowMsRaw, nowIso, lockTtlRaw, leaseToken] = argv;
          const h = hashes.get(itemKey);
          if (!h) return null;
          const st = h.get('status');
          if (st === 'delivered' || st === 'failed') {
            zsets.get(dueKey)?.delete(deliveryId!);
            return null;
          }
          const attempts = Number(h.get('attempts') ?? '0');
          const maxAttempts = Number(h.get('maxAttempts') ?? '2');
          if (attempts >= maxAttempts) {
            h.delete('payload');
            h.delete('nextAttemptAtMs');
            h.delete('leaseToken');
            h.delete('leaseExpiresAtMs');
            h.set('status', 'failed');
            h.set('error', 'callback_lease_attempts_exhausted');
            h.set('updatedAt', nowIso!);
            zsets.get(dueKey)?.delete(deliveryId!);
            return toFlat(h);
          }
          const leaseExpMs = Number(nowMsRaw) + Number(lockTtlRaw);
          h.set('attempts', String(attempts + 1));
          h.set('status', 'delivering');
          h.set('leaseToken', leaseToken!);
          h.set('leaseExpiresAtMs', String(leaseExpMs));
          h.set('updatedAt', nowIso!);
          const z = zsets.get(dueKey) ?? new Map<string, number>();
          z.set(deliveryId!, leaseExpMs);
          zsets.set(dueKey, z);
          return toFlat(h);
        }
        return null;
      },
    } as unknown as Redis;

    const redisPort = createRedisCloudTurnJobPort(redisMock, { claimLockTtlMs: 500, maxCallbackAttempts: 1 });
    // Webhook callback without contextMeta.channelPlatform relies on explicit input.platform persisted in Redis hash.
    const enqueued = await redisPort.enqueueCallback!({
      deliveryId: 'cb-crash-redis-1',
      jobId: 'job-crash-1',
      channelId: 'ch-crash-1',
      platform: 'discord',
      payload: { deliveryUrl: 'https://hook.example.test/cb', text: 'hello' },
    });
    assert.equal(enqueued.platform, 'discord');
    const itemKey = `${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-crash-redis-1`;
    assert.equal(hashes.get(itemKey)?.get('platform'), 'discord');

    // Attempt 1 claimed -> simulated worker crash (lease expires).
    const [claimed1] = await redisPort.claimPendingCallbacks!(5);
    assert.equal(claimed1?.attempts, 1);
    assert.equal(claimed1?.platform, 'discord');
    hashes.get(itemKey)!.set('leaseExpiresAtMs', String(Date.now() - 10));
    zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)!.set('cb-crash-redis-1', Date.now() - 10);

    // Reclaim hits maxAttempts=1 -> transitions to failed, populates CB_DLQ_KEY, increments failed/max_attempts on discord.
    const claimed2 = await redisPort.claimPendingCallbacks!(5);
    assert.deepEqual(claimed2, []);
    assert.equal(zsets.get(TURN_JOB_REDIS_KEYS.CB_DLQ_KEY)?.has('cb-crash-redis-1'), true);
    assert.equal(
      await getMetricValue('opengame_channel_callback_deliveries_total', {
        platform: 'discord',
        outcome: 'failed',
        reason: 'max_attempts',
      }),
      1,
    );

    // 2. Stale-lease CAS fencing in deliverChannelCallback must NOT increment delivered/retrying/failed metrics.
    const channel = makeChannel({
      id: '66666666-6666-4666-8666-666666666666',
      platform: 'feishu',
      config: normalizeChannelConfig('feishu', { accessPolicy: 'allowlist', allowedSenders: ['u-ok'] }),
    });
    const store = createMinimalChannelStore([channel]);
    const fencedTurnJobs = {
      markCallbackDelivered: async () => null,
      markCallbackFailed: async () => null,
      scheduleCallbackRetry: async () => null,
    };

    const staleCb = {
      deliveryId: 'cb-stale-1',
      jobId: 'job-stale-1',
      channelId: channel.id,
      platform: 'feishu' as const,
      status: 'delivering' as const,
      attempts: 1,
      leaseToken: 'expired-token',
      payload: { deliveryUrl: 'https://hook.example.test/ok', text: 'hi' },
      updatedAt: new Date().toISOString(),
    };

    // Stale delivered
    await deliverChannelCallback(staleCb, {
      turnJobs: fencedTurnJobs,
      store,
      workerId: 'w-stale',
      fetchImpl: async () => new Response('ok', { status: 200 }),
    });
    // Stale failed/retry
    await deliverChannelCallback(staleCb, {
      turnJobs: fencedTurnJobs,
      store,
      workerId: 'w-stale',
      fetchImpl: async () => new Response('err', { status: 500 }),
    });
    // Stale revoked
    await deliverChannelCallback(
      { ...staleCb, originSenderId: 'u-revoked', payload: { chatId: 'c1', text: 'hi' } },
      { turnJobs: fencedTurnJobs, store, workerId: 'w-stale' },
    );

    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'feishu', outcome: 'delivered', reason: 'none' }), 0);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'feishu', outcome: 'retrying', reason: 'http_error' }), 0);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'feishu', outcome: 'failed', reason: 'max_attempts' }), 0);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'feishu', outcome: 'revoked', reason: 'access_revoked' }), 0);
  });

  it('records callback delivery metrics (delivered, retrying, failed max_attempts, revoked) and bot test/service metrics', async () => {
    const channel = makeChannel({
      id: '33333333-3333-4333-8333-333333333333',
      platform: 'slack',
      config: normalizeChannelConfig('slack', { accessPolicy: 'allowlist', allowedSenders: ['u-ok'] }),
    });
    const store = createMinimalChannelStore([channel]);
    const turnJobs = createInMemoryCloudTurnJobPort({ maxCallbackAttempts: 2 });

    // 1. Webhook delivery success -> delivered.
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-ok',
      jobId: 'job-ok',
      channelId: channel.id,
      platform: 'slack',
      payload: { deliveryUrl: 'https://hook.example.test/ok', text: 'done', contextMeta: { channelPlatform: 'slack' } },
    });
    const [claimedOk] = await turnJobs.claimPendingCallbacks!(10);
    const okOutcome = await deliverChannelCallback(claimedOk!, {
      turnJobs,
      store,
      workerId: 'w-1',
      fetchImpl: async () => new Response('ok', { status: 200 }),
    });
    assert.equal(okOutcome, 'delivered');

    // 2. Webhook delivery failing twice -> retrying then failed (max_attempts).
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-fail',
      jobId: 'job-fail',
      channelId: channel.id,
      platform: 'slack',
      payload: { deliveryUrl: 'https://hook.example.test/fail', text: 'boom', contextMeta: { channelPlatform: 'slack' } },
    });
    const [claimedFail1] = await turnJobs.claimPendingCallbacks!(10);
    const retryOutcome = await deliverChannelCallback(claimedFail1!, {
      turnJobs,
      store,
      workerId: 'w-1',
      maxAttempts: 2,
      retryBaseMs: 1,
      retryMaxMs: 1,
      fetchImpl: async () => new Response('err', { status: 502 }),
    });
    assert.equal(retryOutcome, 'retrying');
    // Force immediate due for second attempt.
    turnJobs.callbacks.get('cb-fail')!.nextAttemptAt = new Date(Date.now() - 1_000).toISOString();
    const [claimedFail2] = await turnJobs.claimPendingCallbacks!(10);
    const dlqOutcome = await deliverChannelCallback(claimedFail2!, {
      turnJobs,
      store,
      workerId: 'w-1',
      maxAttempts: 2,
      fetchImpl: async () => new Response('err', { status: 502 }),
    });
    assert.equal(dlqOutcome, 'failed');

    // 3. Revoked sender callback -> outcome="revoked", reason="access_revoked" (NOT outcome="failed").
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-revoked',
      jobId: 'job-revoked',
      channelId: channel.id,
      platform: 'slack',
      originSenderId: 'u-removed',
      payload: { chatId: 'c-1', text: 'secret', contextMeta: { channelPlatform: 'slack', originSenderId: 'u-removed' } },
    });
    const [claimedRevoked] = await turnJobs.claimPendingCallbacks!(10);
    const revokedOutcome = await deliverChannelCallback(claimedRevoked!, {
      turnJobs,
      store,
      workerId: 'w-1',
    });
    assert.equal(revokedOutcome, 'failed');

    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'slack', outcome: 'delivered', reason: 'none' }), 1);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'slack', outcome: 'retrying', reason: 'http_error' }), 1);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'slack', outcome: 'failed', reason: 'max_attempts' }), 1);
    assert.equal(await getMetricValue('opengame_channel_callback_deliveries_total', { platform: 'slack', outcome: 'revoked', reason: 'access_revoked' }), 1);

    // 4. Bot test failure in service.ts records opengame_channel_bot_test_total.
    const service = createChannelService({
      store,
      coordinator: createLocalChannelCoordinator(),
      router: createChannelRouter({
        store,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      }),
      publicOrigin: 'https://cloud.opendesign.local',
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: 'invalid_auth' }), { status: 200 }),
      cloudMode: true,
    });
    const testRes = await service.testDraft(
      { workspaceId: channel.workspaceId, ownerId: channel.ownerId },
      { platform: 'slack', credentials: { botToken: 'xoxb-bad', appToken: 'xapp-bad' } },
    );
    assert.equal(testRes.ok, false);
    const slackBotTestErrors =
      (await getMetricValue('opengame_channel_bot_test_total', { platform: 'slack', outcome: 'error', reason: 'bot_token_invalid' })) ?? 0;
    const slackAppTestErrors =
      (await getMetricValue('opengame_channel_bot_test_total', { platform: 'slack', outcome: 'error', reason: 'app_token_invalid' })) ?? 0;
    const slackOtherTestErrors =
      (await getMetricValue('opengame_channel_bot_test_total', { platform: 'slack', outcome: 'error', reason: 'other' })) ?? 0;
    assert.equal(slackBotTestErrors + slackAppTestErrors + slackOtherTestErrors, 1);

    // 5. Gateway manager exposes live connected count per platform and cleans up on close.
    const gw = createChannelGatewayManager({
      store: createMinimalChannelStore([]),
      coordinator: createLocalChannelCoordinator(),
      router: createChannelRouter({
        store: createMinimalChannelStore([]),
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      }),
    });
    assert.deepEqual(gw.getConnectedCountsByPlatform(), { feishu: 0, discord: 0, slack: 0, other: 0 });
    await gw.close();
  });

  it('records Odi UX performance Histograms for turns, Brain LLM calls, and meta-tools with bounded labels', async () => {
    resetMetricsForTests();

    const owner: PersonalAgentOwner = { workspaceId: 'ws-odi-perf', ownerId: 'owner-odi-perf' };
    const brain: PersonalAgentBrainPort = {
      async runTurn(req) {
        const res = await req.executeTool('sessions_list', {});
        assert.equal(res.ok, true);
        return { text: 'Checked your active sessions.' };
      },
    };
    const runtime = createPersonalAgentRuntime({
      store: createInMemoryPersonalAgentStore(),
      sessions: createNoopSessionsPort(),
      publicOrigin: 'https://cloud.opendesign.local',
      brain,
      cloudMode: true,
      schedulerSupported: false,
    });

    await runtime.handleTurn(owner, { text: 'List my sessions' }, { kind: 'web' }, { requestId: 'odi-perf-1' });
    // Synthetic traffic must never pollute user-experience turn latency histograms.
    await runtime.handleTurn(
      owner,
      { text: 'Synthetic probe' },
      { kind: 'web' },
      { requestId: 'odi-perf-syn', isSynthetic: true },
    );

    recordOdiBrainLlmDuration({ outcome: 'ok', durationSeconds: 1.25 });
    recordOdiBrainLlmDuration({ outcome: 'timeout', durationSeconds: 30 });
    recordOdiToolCallDuration({ tool: 'unlisted_custom_tool', outcome: 'error', durationSeconds: 0.4 });
    recordOdiTurnDuration({ surface: 'web', outcome: 'failed', dispatchedAsync: false, durationSeconds: 2.5 });

    const rendered = await renderPrometheusMetrics();
    assert.match(
      rendered,
      /opengame_odi_turn_duration_seconds_count\{surface="web",outcome="succeeded",dispatched_async="false"\} 1\b/,
    );
    assert.match(
      rendered,
      /opengame_odi_turn_duration_seconds_count\{surface="web",outcome="failed",dispatched_async="false"\} 1\b/,
    );
    assert.match(
      rendered,
      /opengame_odi_tool_call_duration_seconds_count\{tool="sessions_list",outcome="ok"\} 1\b/,
    );
    assert.match(
      rendered,
      /opengame_odi_tool_call_duration_seconds_count\{tool="other",outcome="error"\} 1\b/,
    );
    assert.match(
      rendered,
      /opengame_odi_brain_llm_duration_seconds_count\{outcome="ok"\} 1\b/,
    );
    assert.match(
      rendered,
      /opengame_odi_brain_llm_duration_seconds_count\{outcome="timeout"\} 1\b/,
    );
    assert.doesNotMatch(rendered, /unlisted_custom_tool/);
  });

  it('stops adapter reconnect loops on permanent credential errors while keeping backoff retries on transient 5xx/429 failures', async () => {
    const OriginalSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
      OriginalSetTimeout(fn, typeof ms === 'number' && ms >= 1000 ? 15 : ms, ...args)) as typeof setTimeout;

    try {
      // 1. Feishu: "app_id is invalid" stops after 1 endpoint call; HTTP 503 keeps retrying.
      let feishuPermCalls = 0;
      const feishuPermStatuses: Array<{ status: string; error?: string | null }> = [];
      const feishuBad = makeChannel({
        id: 'ch-feishu-perm',
        platform: 'feishu',
        transport: 'feishu_ws',
        botIdentity: { botId: 'bot-existing' },
      });
      const feishuPermTransport = await getChannelAdapter('feishu').startTransport!(
        feishuBad,
        {
          onInbound: async () => {},
          onStatus: async (status, error) => {
            feishuPermStatuses.push({ status, error });
          },
        },
        {
          fetchImpl: async (url) => {
            const u = String(url);
            if (u.includes('/callback/ws/endpoint')) {
              feishuPermCalls += 1;
              return Response.json({ code: 10003, msg: 'app_id is invalid' }, { status: 200 });
            }
            return Response.json({ code: 10003, msg: 'app_id is invalid' }, { status: 200 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await feishuPermTransport.stop();
      assert.equal(feishuPermCalls, 1, 'Feishu adapter must stop reconnecting on permanent app_id is invalid');
      assert.ok(feishuPermStatuses.some((s) => s.status === 'error' && s.error?.includes('app_id is invalid')));

      let feishuTransientCalls = 0;
      const feishuTransientTransport = await getChannelAdapter('feishu').startTransport!(
        makeChannel({ id: 'ch-feishu-503', platform: 'feishu', transport: 'feishu_ws' }),
        { onInbound: async () => {} },
        {
          fetchImpl: async (url) => {
            if (String(url).includes('/callback/ws/endpoint')) {
              feishuTransientCalls += 1;
            }
            return new Response('Service Unavailable', { status: 503 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await feishuTransientTransport.stop();
      assert.ok(feishuTransientCalls >= 2, `Feishu adapter must retry transient 503, saw ${feishuTransientCalls}`);

      // 2. Discord: GET /gateway/bot 401: Unauthorized stops after 1 call; HTTP 503 keeps retrying.
      let discordPermCalls = 0;
      const discordPermTransport = await getChannelAdapter('discord').startTransport!(
        makeChannel({
          id: 'ch-discord-401',
          platform: 'discord',
          transport: 'discord_gateway',
          credentials: { botToken: 'bad-discord-token' },
        }),
        { onInbound: async () => {} },
        {
          fetchImpl: async () => {
            discordPermCalls += 1;
            return Response.json({ message: '401: Unauthorized', code: 0 }, { status: 401 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await discordPermTransport.stop();
      assert.equal(discordPermCalls, 1, 'Discord adapter must stop reconnecting on 401: Unauthorized');

      let discordTransientCalls = 0;
      const discordTransientTransport = await getChannelAdapter('discord').startTransport!(
        makeChannel({
          id: 'ch-discord-503',
          platform: 'discord',
          transport: 'discord_gateway',
          credentials: { botToken: 'good-discord-token' },
        }),
        { onInbound: async () => {} },
        {
          fetchImpl: async () => {
            discordTransientCalls += 1;
            return new Response('Bad Gateway', { status: 502 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await discordTransientTransport.stop();
      assert.ok(discordTransientCalls >= 2, `Discord adapter must retry transient 502, saw ${discordTransientCalls}`);

      // 3. Slack: apps.connections.open invalid_auth stops after 1 call; ratelimited keeps retrying.
      let slackPermCalls = 0;
      const slackPermTransport = await getChannelAdapter('slack').startTransport!(
        makeChannel({
          id: 'ch-slack-auth',
          platform: 'slack',
          transport: 'slack_socket_mode',
          credentials: { botToken: 'xoxb-bad', appToken: 'xapp-bad' },
        }),
        { onInbound: async () => {} },
        {
          fetchImpl: async (url) => {
            if (String(url).endsWith('/apps.connections.open')) {
              slackPermCalls += 1;
              return Response.json({ ok: false, error: 'invalid_auth' }, { status: 200 });
            }
            return Response.json({ ok: false, error: 'invalid_auth' }, { status: 200 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await slackPermTransport.stop();
      assert.equal(slackPermCalls, 1, 'Slack adapter must stop reconnecting on invalid_auth');

      let slackTransientCalls = 0;
      const slackTransientTransport = await getChannelAdapter('slack').startTransport!(
        makeChannel({
          id: 'ch-slack-429',
          platform: 'slack',
          transport: 'slack_socket_mode',
          credentials: { botToken: 'xoxb-ok', appToken: 'xapp-ok' },
        }),
        { onInbound: async () => {} },
        {
          fetchImpl: async (url) => {
            if (String(url).endsWith('/apps.connections.open')) {
              slackTransientCalls += 1;
              return Response.json({ ok: false, error: 'ratelimited' }, { status: 429 });
            }
            return Response.json({ ok: true, user_id: 'U1' }, { status: 200 });
          },
        },
      );
      await new Promise((r) => OriginalSetTimeout(r, 60));
      await slackTransientTransport.stop();
      assert.ok(slackTransientCalls >= 2, `Slack adapter must retry transient 429 ratelimited, saw ${slackTransientCalls}`);
    } finally {
      globalThis.setTimeout = OriginalSetTimeout;
    }
  });

  it('circuit-breaks permanent credential failures in gateway-manager without polluting event="error", releases lease, and recovers on credential change or reload', async () => {
    const OriginalWebSocket = globalThis.WebSocket;
    class FakeConnectWebSocket extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      constructor(_url: string) {
        super();
        queueMicrotask(() => {
          this.dispatchEvent(new Event('open'));
        });
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FakeConnectWebSocket as unknown as typeof WebSocket;

    const feishuChannel = makeChannel({
      id: '88888888-8888-4888-8888-888888888881',
      platform: 'feishu',
      transport: 'feishu_ws',
      botIdentity: { botId: 'bot-feishu-1' },
      credentials: { appId: 'cli_invalid', appSecret: 'sec_invalid' },
    });
    const feishuBotDisabledChannel = makeChannel({
      id: '88888888-8888-4888-8888-888888888884',
      platform: 'feishu',
      transport: 'feishu_ws',
      botIdentity: null,
      credentials: { appId: 'cli_no_bot', appSecret: 'sec_no_bot' },
    });
    const feishuHttp401Channel = makeChannel({
      id: '88888888-8888-4888-8888-888888888885',
      platform: 'feishu',
      transport: 'feishu_ws',
      botIdentity: { botId: 'bot-feishu-401' },
      credentials: { appId: 'cli_401', appSecret: 'sec_401' },
    });
    const discordChannel = makeChannel({
      id: '88888888-8888-4888-8888-888888888882',
      platform: 'discord',
      transport: 'discord_gateway',
      credentials: { botToken: 'bad-discord-tok' },
    });
    const store = createMinimalChannelStore([
      feishuChannel,
      feishuBotDisabledChannel,
      feishuHttp401Channel,
      discordChannel,
    ]);
    const coordinator = createLocalChannelCoordinator();
    const leaseReleased: string[] = [];
    const trackedCoordinator = {
      ...coordinator,
      releaseLease: async (channelId: string) => {
        leaseReleased.push(channelId);
        return coordinator.releaseLease(channelId);
      },
    };

    let currentNowMs = 1_000_000;
    let feishuEndpointCalls = 0;
    let feishuNoBotEndpointCalls = 0;
    let feishu401EndpointCalls = 0;
    let discordGatewayCalls = 0;
    let discordExternalFixed = false;

    const gw = createChannelGatewayManager({
      store,
      coordinator: trackedCoordinator,
      credentialCircuitCooldownMs: 60_000,
      nowMs: () => currentNowMs,
      router: createChannelRouter({
        store,
        coordinator: trackedCoordinator,
        runner: {
          runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      }),
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.includes('/callback/ws/endpoint')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { AppID?: string };
          if (body.AppID === 'cli_no_bot') {
            feishuNoBotEndpointCalls += 1;
            return Response.json({ code: 1000040343, msg: 'system busy' }, { status: 200 });
          }
          if (body.AppID === 'cli_401') {
            feishu401EndpointCalls += 1;
            return Response.json({ code: 1, msg: 'auth failed' }, { status: 401 });
          }
          feishuEndpointCalls += 1;
          if (body.AppID === 'cli_valid') {
            return Response.json({
              code: 0,
              data: { URL: 'wss://feishu.example.test/ws?service_id=1', ClientConfig: { PingInterval: 90 } },
            });
          }
          return Response.json({ code: 10003, msg: 'app_id is invalid' }, { status: 200 });
        }
        if (u.includes('/tenant_access_token/')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { app_id?: string };
          if (body.app_id === 'cli_no_bot') {
            return Response.json({ code: 0, tenant_access_token: 'tok-nobot', expire: 7200 });
          }
          return Response.json({ code: 10003, msg: 'app_id is invalid' }, { status: 200 });
        }
        if (u.includes('/bot/v3/info')) {
          return Response.json({ code: 100028, msg: 'app do not have bot' }, { status: 400 });
        }
        if (u.endsWith('/gateway/bot')) {
          discordGatewayCalls += 1;
          if (discordExternalFixed) {
            return Response.json({ url: 'wss://discord.example.test' });
          }
          return Response.json({ message: '401: Unauthorized', code: 0 }, { status: 401 });
        }
        return Response.json({ code: 0 });
      },
    });

    try {
      // 1. First reconcile hits all permanent credential errors -> circuit-breaks all, releases leases, records credential_invalid (0 event="error").
      await gw.reconcile();
      assert.equal(feishuEndpointCalls, 1);
      assert.equal(feishuNoBotEndpointCalls, 0, 'testConnection detecting FEISHU_BOT_NOT_ENABLED must fail fast before /callback/ws/endpoint');
      assert.equal(feishu401EndpointCalls, 1);
      assert.equal(discordGatewayCalls, 1);
      assert.equal(gw.activeCount(), 0);
      assert.ok(leaseReleased.includes(feishuChannel.id), 'Feishu lease must be released on credential circuit-break');
      assert.ok(leaseReleased.includes(feishuBotDisabledChannel.id), 'Feishu bot-disabled lease must be released');
      assert.ok(leaseReleased.includes(feishuHttp401Channel.id), 'Feishu HTTP 401 generic-msg lease must be released');
      assert.ok(leaseReleased.includes(discordChannel.id), 'Discord lease must be released on credential circuit-break');

      const storedFeishu = await store.getByIdPublic(feishuChannel.id);
      const storedDiscord = await store.getByIdPublic(discordChannel.id);
      assert.equal(storedFeishu?.status, 'error');
      assert.ok(storedFeishu?.lastError?.includes('app_id is invalid'));
      assert.equal(storedDiscord?.status, 'error');
      assert.ok(storedDiscord?.lastError?.includes('401: Unauthorized'));

      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'credential_invalid' }), 3);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'error' }), 0);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'discord', event: 'credential_invalid' }), 1);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'discord', event: 'error' }), 0);

      // 2. Subsequent reconcile() cycles within cooldown MUST skip circuit-broken channels with zero extra calls or lease churn.
      const leaseCountBefore = await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'lease_acquired' });
      await gw.reconcile();
      await gw.reconcile();
      assert.equal(feishuEndpointCalls, 1);
      assert.equal(feishu401EndpointCalls, 1);
      assert.equal(discordGatewayCalls, 1);
      assert.equal(
        await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'lease_acquired' }),
        leaseCountBefore,
      );

      // 3. Updating Feishu credentials changes configSignature -> next reconcile() clears circuit breaker and connects!
      await store.update(
        { workspaceId: feishuChannel.workspaceId, ownerId: feishuChannel.ownerId },
        feishuChannel.id,
        { credentials: { appId: 'cli_valid', appSecret: 'sec_valid' } },
      );
      await gw.reconcile();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(feishuEndpointCalls, 2);
      assert.equal(gw.activeCount(), 1);
      assert.equal(gw.getConnectedCountsByPlatform().feishu, 1);
      assert.equal(discordGatewayCalls, 1, 'Unchanged Discord channel must remain circuit-broken within cooldown');

      // 4. Cooldown expiry allows half-open self-healing probe when external portal is fixed without DB changes.
      discordExternalFixed = true;
      currentNowMs += 61_000;
      await gw.reconcile();
      assert.equal(discordGatewayCalls, 2);
      assert.equal(gw.activeCount(), 2);
    } finally {
      await gw.close();
      globalThis.WebSocket = OriginalWebSocket;
    }
  });

  it('never mis-circuit-breaks transient 5xx responses with auth-like bodies and triggers reload on service.testSaved() recovery', async () => {
    const slackChannel = makeChannel({
      id: '88888888-8888-4888-8888-888888888886',
      platform: 'slack',
      transport: 'slack_socket_mode',
      credentials: { botToken: 'xoxb-ok', appToken: 'xapp-ok' },
    });
    const store = createMinimalChannelStore([slackChannel]);
    const coordinator = createLocalChannelCoordinator();
    const publishedSync: Array<{ channelId: string; action: string }> = [];
    const trackedCoordinator = {
      ...coordinator,
      publishSync: async (msg: Parameters<typeof coordinator.publishSync>[0]) => {
        publishedSync.push({ channelId: msg.channelId, action: msg.action });
        return coordinator.publishSync(msg);
      },
    };

    const gw = createChannelGatewayManager({
      store,
      coordinator: trackedCoordinator,
      router: createChannelRouter({
        store,
        coordinator: trackedCoordinator,
        runner: {
          runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      }),
      fetchImpl: async (url) => {
        if (String(url).endsWith('/apps.connections.open')) {
          return Response.json({ ok: false, error: 'invalid_auth' }, { status: 503 });
        }
        return Response.json({ ok: true, user_id: 'U1' }, { status: 200 });
      },
    });

    try {
      // HTTP 503 with auth-like JSON body must NOT circuit-break; stays in running with event="error".
      await gw.reconcile();
      assert.equal(gw.activeCount(), 1);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'slack', event: 'credential_invalid' }), 0);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'slack', event: 'error' }), 1);

      // Feishu HTTP 503 on tenant_access_token with auth-like msg ("invalid param") must also fail-open and NOT circuit-break.
      let feishu503EndpointHits = 0;
      const feishu503Channel = makeChannel({
        id: '88888888-8888-4888-8888-888888888887',
        platform: 'feishu',
        transport: 'feishu_ws',
        botIdentity: null,
        credentials: { appId: 'cli_503', appSecret: 'sec_503' },
      });
      const feishu503Transport = await getChannelAdapter('feishu').startTransport!(
        feishu503Channel,
        { onInbound: async () => {} },
        {
          fetchImpl: async (url) => {
            if (String(url).includes('/callback/ws/endpoint')) {
              feishu503EndpointHits += 1;
              return new Response('Service Unavailable', { status: 503 });
            }
            return Response.json({ code: 10003, msg: 'invalid param' }, { status: 503 });
          },
        },
      );
      await feishu503Transport.stop();
      assert.equal(feishu503EndpointHits, 1, 'Transient HTTP 503 during Feishu testConnection must not short-circuit /callback/ws/endpoint');

      // service.testSaved() succeeding on an enabled channel in error state publishes a reload sync event.
      await store.updateRuntimeState(slackChannel.id, { status: 'error', lastError: 'old error' });
      const svc = createChannelService({
        store,
        coordinator: trackedCoordinator,
        router: createChannelRouter({
          store,
          coordinator: trackedCoordinator,
          runner: {
            runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
            stopTurn: async () => {},
            answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
            getChat: async () => null,
          },
          publicOrigin: 'https://cloud.opendesign.local',
        }),
        publicOrigin: 'https://cloud.opendesign.local',
        fetchImpl: async (url) => {
          if (String(url).endsWith('/auth.test')) {
            return Response.json({ ok: true, user_id: 'U1', user: 'odi', team: 'Team' });
          }
          return Response.json({ ok: true, url: 'wss://slack.example.test/ws' });
        },
        cloudMode: true,
      });
      const testRes = await svc.testSaved(
        { workspaceId: slackChannel.workspaceId, ownerId: slackChannel.ownerId },
        slackChannel.id,
      );
      assert.equal(testRes.ok, true);
      assert.ok(
        publishedSync.some((m) => m.channelId === slackChannel.id && m.action === 'reload'),
        'service.testSaved() recovery on enabled error channel must publish reload sync',
      );
    } finally {
      await gw.close();
    }
  });

  it('circuit-breaks post-connect Discord fatal close (4014) without emitting disconnected/error noise', async () => {
    const OriginalWebSocket = globalThis.WebSocket;
    const sockets: EventTarget[] = [];
    class FakeDiscordPostConnectSocket extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      constructor(_url: string) {
        super();
        sockets.push(this);
        queueMicrotask(() => {
          this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 60000 } }) }));
        });
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = FakeDiscordPostConnectSocket as unknown as typeof WebSocket;

    const discordChannel = makeChannel({
      id: '88888888-8888-4888-8888-888888888883',
      platform: 'discord',
      transport: 'discord_gateway',
      credentials: { botToken: 'tok-intents-missing' },
    });
    const store = createMinimalChannelStore([discordChannel]);
    const coordinator = createLocalChannelCoordinator();
    let gatewayLookups = 0;

    const gw = createChannelGatewayManager({
      store,
      coordinator,
      router: createChannelRouter({
        store,
        coordinator,
        runner: {
          runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.local',
      }),
      fetchImpl: async () => {
        gatewayLookups += 1;
        return Response.json({ url: 'wss://discord.example.test' });
      },
    });

    try {
      await gw.reconcile();
      assert.equal(gw.activeCount(), 1);
      assert.equal(gatewayLookups, 1);

      const ws = sockets[0]!;
      ws.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify({
          op: 0,
          s: 1,
          t: 'READY',
          d: { session_id: 's1', user: { id: 'bot-1', username: 'Bot' } },
        }),
      }));
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(gw.getConnectedCountsByPlatform().discord, 1);

      // Simulate Discord closing with 4014 Disallowed intent after connect.
      const closeEvt = new Event('close') as Event & { code?: number; reason?: string };
      closeEvt.code = 4014;
      closeEvt.reason = 'Disallowed intent';
      ws.dispatchEvent(closeEvt);
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(gw.activeCount(), 0, 'Post-connect 4014 must tear down running entry and release lease');
      assert.equal(gw.getConnectedCountsByPlatform().discord, 0);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'discord', event: 'credential_invalid' }), 1);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'discord', event: 'error' }), 0);
      assert.equal(await getMetricValue('opengame_channel_gateway_events_total', { platform: 'discord', event: 'disconnected' }), 0);

      // Next reconcile must NOT restart it.
      await gw.reconcile();
      assert.equal(gatewayLookups, 1);
      assert.equal(gw.activeCount(), 0);
    } finally {
      await gw.close();
      globalThis.WebSocket = OriginalWebSocket;
    }
  });
});
