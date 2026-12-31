import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { normalizeChannelConfig } from '../../shared/channels.ts';
import type { SuperAgentChat } from '../../shared/super-agent.ts';
import { createCloudChannelBridgeMethods } from '../../src/channels/cloud-bridge-turn.ts';
import { createTurnJobConsumerHandler } from '../../src/channels/cloud-turn-job-bridge.ts';
import { createChannelGatewayManager } from '../../src/channels/gateway-manager.ts';
import { isProgressMessageFinalized } from '../../src/channels/interaction.ts';
import {
  classifyPermanentCallbackDeliveryError,
  sanitizeChannelLogDetail,
} from '../../src/channels/observability.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import {
  computeCallbackBackoffMs,
  createInMemoryCloudTurnJobPort,
  DEFAULT_CALLBACK_RETRY_BASE_MS,
  DEFAULT_CALLBACK_RETRY_MAX_MS,
} from '../../src/channels/turn-job-port.ts';
import type {
  ChannelCoordinatorPort,
  ChannelStorePort,
  DecryptedChannel,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { deliverChannelCallback } from '../../src/entrypoints/worker-channels.ts';
import { metricsRegistry } from '../../src/observability/metrics.ts';

async function getMetricValue(
  metricName: string,
  matchLabels: Record<string, string>,
): Promise<number> {
  const metric = metricsRegistry.getSingleMetric(metricName);
  if (!metric) return 0;
  const data = await metric.get();
  let total = 0;
  for (const row of data.values) {
    const matches = Object.entries(matchLabels).every(
      ([key, value]) => String(row.labels[key] ?? '') === value,
    );
    if (matches) total += Number(row.value ?? 0);
  }
  return total;
}

function makeChannel(overrides?: Partial<DecryptedChannel>): DecryptedChannel {
  const platform = overrides?.platform ?? 'feishu';
  const now = new Date().toISOString();
  return {
    id: overrides?.id ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    workspaceId: overrides?.workspaceId ?? '11111111-1111-4111-8111-111111111111',
    ownerId: overrides?.ownerId ?? '22222222-2222-4222-8222-222222222222',
    platform,
    transport: overrides?.transport ?? (platform === 'discord' ? 'discord_gateway' : platform === 'slack' ? 'slack_socket_mode' : 'feishu_ws'),
    name: overrides?.name ?? 'Reliability Test Bot',
    enabled: overrides?.enabled ?? true,
    config: overrides?.config ?? normalizeChannelConfig(platform, { accessPolicy: 'open' }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'v1:placeholder',
    webhookSecretHash: null,
    botIdentity: null,
    credentials: overrides?.credentials ?? { appId: 'cli_test_app', appSecret: 'sec_test' },
    status: overrides?.status ?? 'disconnected',
    lastError: overrides?.lastError ?? null,
    lastConnectedAt: overrides?.lastConnectedAt ?? null,
    lastEventAt: overrides?.lastEventAt ?? null,
    createdAt: overrides?.createdAt ?? now,
    updatedAt: overrides?.updatedAt ?? now,
  };
}

function createMinimalChannelStore(channels: DecryptedChannel[]): ChannelStorePort {
  const map = new Map(channels.map((ch) => [ch.id, ch]));
  return {
    listByOwner: async (owner) =>
      [...map.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const ch = map.get(id);
      return ch && ch.workspaceId === owner.workspaceId && ch.ownerId === owner.ownerId ? ch : null;
    },
    getByIdPublic: async (id) => map.get(id) ?? null,
    listEnabledPersistent: async () => [...map.values()].filter((c) => c.enabled),
    create: async () => {
      throw new Error('not implemented');
    },
    update: async () => null,
    updateRuntimeState: async (id, patch) => {
      const existing = map.get(id);
      if (existing) map.set(id, { ...existing, ...patch });
    },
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
    listPairings: async () => [],
    findPendingPairingBySender: async () => null,
    findPairingByCode: async () => null,
    findPairingById: async () => null,
    createPairing: async () => {
      throw new Error('not implemented');
    },
    updatePairingStatus: async () => null,
  };
}

function captureConsoleLogs(): {
  lines: Array<{ level: 'warn' | 'error'; parsed: Record<string, unknown> }>;
  restore: () => void;
} {
  const origWarn = console.warn;
  const origError = console.error;
  const lines: Array<{ level: 'warn' | 'error'; parsed: Record<string, unknown> }> = [];
  const capture = (level: 'warn' | 'error') => (arg: unknown) => {
    if (typeof arg === 'string' && arg.startsWith('{')) {
      try {
        lines.push({ level, parsed: JSON.parse(arg) as Record<string, unknown> });
      } catch {
        // fail-open: non-JSON console output is ignored by structured log test capture.
      }
    }
  };
  console.warn = capture('warn');
  console.error = capture('error');
  return {
    lines,
    restore: () => {
      console.warn = origWarn;
      console.error = origError;
    },
  };
}

describe('OPEND-9855 channel callback/lease reliability & long-turn progress heartbeats', () => {
  beforeEach(() => {
    metricsRegistry.resetMetrics();
  });

  it('sanitizes secrets/URL queries in Loki error_detail and raises callback retry backoff defaults to 3s..60s', () => {
    assert.equal(DEFAULT_CALLBACK_RETRY_BASE_MS, 3_000);
    assert.equal(DEFAULT_CALLBACK_RETRY_MAX_MS, 60_000);
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6].map((attempt) => computeCallbackBackoffMs(attempt)),
      [3_000, 6_000, 12_000, 24_000, 48_000, 60_000],
    );

    // Built at runtime so the tracked-source secret scanner never sees a literal token fixture.
    const syntheticJwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "sig12345678"].join('.');
    const syntheticSlackAppToken = ["xapp", "1", "A1", "2", "xyz"].join('-');
    const detail = sanitizeChannelLogDetail(
      new Error(
        `POST https://hook.example.test/cb?token=secret123&sig=abc rediss://default:redisPass@10.0.0.1:6379 https://discord.com/api/webhooks/123456/whSecretTok Bearer ${syntheticJwt} {"app_secret":"jsonSec"} tenant_access_token=tat123 signingSecret=sig99 ${syntheticSlackAppToken} xoxb-123-456 cli_a1b2c3`,
      ),
      400,
    );
    assert.ok(detail);
    assert.doesNotMatch(
      detail,
      new RegExp(["secret123", "redisPass", "whSecretTok", syntheticJwt.slice(0, 8), "jsonSec", "tat123", "sig99", syntheticSlackAppToken.slice(0, 9), "xoxb-123", "cli_a1b2c3"].map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join('|')),
    );
    assert.match(detail, /rediss:\/\/\[redacted\]@10\.0\.0\.1:6379/);
    assert.match(detail, /\/webhooks\/123456\/\[redacted\]/);
    assert.match(detail, /https:\/\/hook\.example\.test\/cb\?\[redacted\]/);
    assert.match(detail, /Bearer \[redacted\]/);
    assert.match(detail, /tenant_access_token=\[redacted\]/);
    assert.match(detail, /signingSecret=\[redacted\]/);
  });

  it('fails fast on permanent callback delivery errors without polluting callbacks_dlq, while retrying transient errors with error_detail', async () => {
    // Platform-scoped permanent errors match real adapter wording and anchored codes.
    assert.ok(classifyPermanentCallbackDeliveryError(new Error('Bot/User can NOT be out of the chat.'), { platform: 'feishu' }));
    assert.ok(classifyPermanentCallbackDeliveryError(new Error('Feishu send failed (230002)'), { platform: 'feishu' }));
    assert.ok(classifyPermanentCallbackDeliveryError(new Error('Cannot send messages to this user'), { platform: 'discord' }));
    assert.ok(classifyPermanentCallbackDeliveryError(new Error('Slack postMessage failed: channel_not_found'), { platform: 'slack' }));
    // Retryable errors, expired Feishu token 99991663, cross-platform code 10003, and bare ports must fail open (retry).
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('Feishu send rate limited (429)'), { platform: 'feishu' }), null);
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('invalid tenant_access_token (99991663)'), { platform: 'feishu' }), null);
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('invalid param (10003)'), { platform: 'feishu' }), null);
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('connect EHOSTUNREACH 10.0.1.5:50001'), { platform: 'discord' }), null);
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('socket hang up req-10003'), { platform: 'discord' }), null);
    assert.equal(classifyPermanentCallbackDeliveryError(new Error('ECONNRESET upstream timeout'), { platform: 'feishu' }), null);

    const channel = makeChannel({
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      platform: 'feishu',
    });
    const store = createMinimalChannelStore([channel]);
    const turnJobs = createInMemoryCloudTurnJobPort({ maxCallbackAttempts: 2 });
    const logs = captureConsoleLogs();

    try {
      // 1. Permanent webhook HTTP 410 (Gone) -> fails fast without retries or DLQ entry.
      await turnJobs.enqueueCallback!({
        deliveryId: 'cb-perm-410',
        jobId: 'job-perm-410',
        channelId: channel.id,
        platform: 'feishu',
        payload: { deliveryUrl: 'https://hook.example.test/gone?token=leakme', text: 'done' },
      });
      const [claimed410] = await turnJobs.claimPendingCallbacks!(1);
      const outcome410 = await deliverChannelCallback(claimed410!, {
        turnJobs,
        store,
        workerId: 'w-test',
        fetchImpl: async () => new Response('gone', { status: 410 }),
      });
      assert.equal(outcome410, 'failed');
      const rec410 = await turnJobs.getCallback!('cb-perm-410');
      assert.equal(rec410?.status, 'failed');
      assert.equal(rec410?.attempts, 1, 'permanent HTTP 410 must not burn retries');
      assert.equal(rec410?.deadLetter, false, 'permanent HTTP 410 must stay out of callbacks_dlq');

      const snapshotAfter410 = await turnJobs.getMetricsSnapshot!();
      assert.equal(snapshotAfter410.queueDepth.callbacks_dlq, 0);

      // 2. Permanent Feishu adapter error ("Bot/User can NOT be out of the chat.") -> fails fast without retries or DLQ entry.
      await turnJobs.enqueueCallback!({
        deliveryId: 'cb-perm-feishu',
        jobId: 'job-perm-feishu',
        channelId: channel.id,
        platform: 'feishu',
        payload: { chatId: 'oc_deleted_group', text: 'hello' },
      });
      const [claimedFeishu] = await turnJobs.claimPendingCallbacks!(1);
      const outcomeFeishu = await deliverChannelCallback(claimedFeishu!, {
        turnJobs,
        store,
        workerId: 'w-test',
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.includes('tenant_access_token')) {
            return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-ok', expire: 7200 }), { status: 200 });
          }
          return new Response(JSON.stringify({ code: 230002, msg: 'Bot/User can NOT be out of the chat.' }), { status: 400 });
        },
      });
      assert.equal(outcomeFeishu, 'failed');
      const recFeishu = await turnJobs.getCallback!('cb-perm-feishu');
      assert.equal(recFeishu?.attempts, 1);
      assert.equal(recFeishu?.deadLetter, false);
      assert.equal((await turnJobs.getMetricsSnapshot!()).queueDepth.callbacks_dlq, 0);

      // 3. Transient webhook HTTP 502 -> retries then enters DLQ, logging sanitized error_detail on both.
      await turnJobs.enqueueCallback!({
        deliveryId: 'cb-transient-502',
        jobId: 'job-transient-502',
        channelId: channel.id,
        platform: 'feishu',
        payload: { deliveryUrl: 'https://hook.example.test/flaky', text: 'retry me' },
      });
      const [claimed502a] = await turnJobs.claimPendingCallbacks!(1);
      const out502a = await deliverChannelCallback(claimed502a!, {
        turnJobs,
        store,
        workerId: 'w-test',
        maxAttempts: 2,
        retryBaseMs: 1,
        retryMaxMs: 1,
        fetchImpl: async () => new Response('bad gateway', { status: 502 }),
      });
      assert.equal(out502a, 'retrying');
      turnJobs.callbacks.get('cb-transient-502')!.nextAttemptAt = new Date(Date.now() - 1_000).toISOString();
      const [claimed502b] = await turnJobs.claimPendingCallbacks!(1);
      const out502b = await deliverChannelCallback(claimed502b!, {
        turnJobs,
        store,
        workerId: 'w-test',
        maxAttempts: 2,
        fetchImpl: async () => new Response('bad gateway', { status: 502 }),
      });
      assert.equal(out502b, 'failed');
      assert.equal((await turnJobs.getMetricsSnapshot!()).queueDepth.callbacks_dlq, 1);

      const permLog = logs.lines.find((l) => l.parsed.event === 'channel_callback_permanent_failed' && l.parsed.delivery_id === 'cb-perm-410');
      assert.ok(permLog);
      assert.equal(permLog.parsed.error_detail, 'Callback delivery HTTP 410');

      const retryLog = logs.lines.find((l) => l.parsed.event === 'channel_callback_retry' && l.parsed.delivery_id === 'cb-transient-502');
      assert.ok(retryLog);
      assert.equal(retryLog.parsed.error_detail, 'Callback delivery HTTP 502');

      const dlqLog = logs.lines.find((l) => l.parsed.event === 'channel_callback_dlq' && l.parsed.delivery_id === 'cb-transient-502');
      assert.ok(dlqLog);
      assert.equal(dlqLog.parsed.error_detail, 'Callback delivery HTTP 502');
    } finally {
      logs.restore();
    }
  });

  it('absorbs a single transient Redis lease-renew failure via bounded retry and logs error_detail on consecutive failure', async () => {
    const channel = makeChannel({
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      platform: 'feishu',
    });
    const store = createMinimalChannelStore([channel]);
    const router = createChannelRouter({
      store,
      coordinator: createLocalChannelCoordinator(),
      runner: {
        runTurn: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'c', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        getChat: async () => null,
      },
      publicOrigin: 'https://cloud.opendesign.test',
    });

    const pendingFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        const timer = setTimeout(() => reject(new Error('test timeout')), 250);
        (timer as unknown as { unref?: () => void }).unref?.();
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('aborted'));
        }, { once: true });
      });

    // Scenario A: first renew throws transient Redis rollover error, retry succeeds -> 0 lease_renew_failed.
    let renewCallsA = 0;
    const coordA: ChannelCoordinatorPort = {
      instanceId: 'test-a',
      claimEventDedup: async () => true,
      acquireLease: async () => true,
      renewLease: async () => {
        renewCallsA += 1;
        if (renewCallsA === 1) throw new Error('ECONNRESET redis rollover');
        return true;
      },
      releaseLease: async () => {},
      publishSync: async () => {},
      subscribeSync: async () => async () => {},
    };
    const gwA = createChannelGatewayManager({
      store,
      coordinator: coordA,
      router,
      leaseRenewMs: 25,
      leaseRenewRetryDelayMs: 10,
      reconcileIntervalMs: 60_000,
      fetchImpl: pendingFetch,
    });
    const recA = gwA.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 90));
    await gwA.close();
    await recA;
    assert.ok(renewCallsA >= 2, 'expected initial throw + immediate bounded retry');
    assert.equal(
      await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'lease_renew_failed' }),
      0,
      'single transient renew throw absorbed by bounded retry must not emit lease_renew_failed',
    );

    // Scenario B: both initial and retry renew throw -> emits lease_renew_failed with sanitized error_detail.
    const logs = captureConsoleLogs();
    const coordB: ChannelCoordinatorPort = {
      instanceId: 'test-b',
      claimEventDedup: async () => true,
      acquireLease: async () => true,
      renewLease: async () => {
        throw new Error('Redis READONLY auth password=supersecret');
      },
      releaseLease: async () => {},
      publishSync: async () => {},
      subscribeSync: async () => async () => {},
    };
    const gwB = createChannelGatewayManager({
      store,
      coordinator: coordB,
      router,
      leaseRenewMs: 25,
      leaseRenewRetryDelayMs: 10,
      reconcileIntervalMs: 60_000,
      fetchImpl: pendingFetch,
    });
    try {
      const recB = gwB.reconcile();
      await new Promise((resolve) => setTimeout(resolve, 90));
      await gwB.close();
      await recB;
    } finally {
      logs.restore();
    }
    assert.ok(
      (await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'lease_renew_failed' })) >= 1,
    );
    const renewLog = logs.lines.find((l) => l.parsed.event === 'gateway_lease_renew_failed');
    assert.ok(renewLog);
    assert.equal(renewLog.parsed.error_detail, 'Redis READONLY auth password=[redacted]');

    // Scenario C: initial renew throws, retry returns false -> emits lease_lost and stops cleanly.
    let renewCallsC = 0;
    const coordC: ChannelCoordinatorPort = {
      instanceId: 'test-c',
      claimEventDedup: async () => true,
      acquireLease: async () => true,
      renewLease: async () => {
        renewCallsC += 1;
        if (renewCallsC === 1) throw new Error('ECONNRESET');
        return false;
      },
      releaseLease: async () => {},
      publishSync: async () => {},
      subscribeSync: async () => async () => {},
    };
    const gwC = createChannelGatewayManager({
      store,
      coordinator: coordC,
      router,
      leaseRenewMs: 25,
      leaseRenewRetryDelayMs: 10,
      reconcileIntervalMs: 60_000,
      fetchImpl: pendingFetch,
    });
    const recC = gwC.reconcile();
    await new Promise((resolve) => setTimeout(resolve, 90));
    await gwC.close();
    await recC;
    assert.equal(
      await getMetricValue('opengame_channel_gateway_events_total', { platform: 'feishu', event: 'lease_lost' }),
      1,
    );
  });

  it('enqueues milestone working heartbeats with Studio task links and delivers them safely without finalizing or overwriting finished cards', async () => {
    const channel = makeChannel({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      platform: 'feishu',
    });
    const store = createMinimalChannelStore([channel]);
    const turnJobs = createInMemoryCloudTurnJobPort();

    // Simulate real production `cloudChannelAdapters.channelRunner.runTurn`, which blocks
    // inside `pollUntilSettled` until terminal state instead of returning `state: 'running'`.
    let releaseBlockingTurn!: () => void;
    const blockingTurnGate = new Promise<void>((resolve) => {
      releaseBlockingTurn = resolve;
    });
    const handler = createTurnJobConsumerHandler({
      turnJobs,
      routerDeps: {
        store,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        publicOrigin: 'https://cloud.opendesign.test',
      },
      runner: {
        runTurn: async () => {
          await blockingTurnGate;
          return { chatId: 'chat-long-1', state: 'idle', assistantText: '成品已生成！', artifacts: [], approvals: [] };
        },
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        getChat: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '成品已生成！', artifacts: [], approvals: [] }),
      },
      sessions: {
        listSessions: async () => [],
        inspectSession: async () => null,
        searchSessions: async () => [],
        createAndRunSession: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        sendToSession: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        stopSession: async () => {},
        answerSessionApproval: async () => ({ chatId: 'chat-long-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        renameSession: async () => true,
      },
      asyncPollIntervalMs: 15,
      asyncWaitTimeoutMs: 2_000,
      progressHeartbeatMilestonesMs: [20, 80],
    });

    const job = await turnJobs.submit({
      idempotencyKey: 'idem-hb-1',
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: channel.workspaceId, ownerId: channel.ownerId },
        input: {
          channelId: channel.id,
          chatId: 'chat-long-1',
          title: 'Long render',
          text: '帮我做一个多镜头短剧视频',
          requestId: 'req-hb-1',
          inboundContext: {
            platform: 'feishu',
            chatId: 'oc_hb_chat',
            threadKey: 'oc_hb_chat',
            senderId: 'ou_sender',
            messageId: 'om_user_1',
            progressMessageId: 'om_prog_hb_1',
            workingReactionHandle: { messageId: 'om_user_1', reactionId: 'react_typing_1', emoji: 'working' },
          },
        },
      },
    });
    const handlerPromise = handler(job);

    // Wait for milestone 0 heartbeat while the turn is STILL running (before terminal cb exists).
    let hb0 = await turnJobs.getCallback!(`cb-hb-${job.id}-0`);
    for (let i = 0; i < 20 && !hb0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      hb0 = await turnJobs.getCallback!(`cb-hb-${job.id}-0`);
    }
    assert.ok(hb0, 'expected milestone 0 progress heartbeat while blocking runTurn is in flight');

    const hbPayload = hb0.payload as OutboundChannelMessage;
    assert.equal(hbPayload.cardTone, 'working');
    assert.equal(hbPayload.progressMessageId, 'om_prog_hb_1');
    assert.equal(hbPayload.contextMeta?.progressHeartbeat, true);
    assert.ok(hbPayload.links?.some((l) => l.url === 'https://cloud.opendesign.test/agent/chat-long-1'));

    let calls: string[] = [];
    const feishuFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.includes('tenant_access_token')) {
        return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-ok', expire: 7200 }), { status: 200 });
      }
      calls.push(`${method} ${url}`);
      return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_ok', reaction_id: 'r-done' } }), { status: 200 });
    };

    // Deliver live heartbeat while job is still running -> patches placeholder, does NOT finalize, does NOT swap Typing reaction.
    const [claimedHb0] = await turnJobs.claimPendingCallbacks!(5);
    assert.equal(claimedHb0?.deliveryId, `cb-hb-${job.id}-0`);
    const hbOutcome = await deliverChannelCallback(claimedHb0!, {
      turnJobs,
      store,
      workerId: 'w-hb',
      fetchImpl: feishuFetch,
    });
    assert.equal(hbOutcome, 'delivered');
    assert.equal(isProgressMessageFinalized('om_prog_hb_1'), false, 'working heartbeat must NOT finalize placeholder');
    assert.ok(calls.some((c) => c.startsWith('PATCH ') && c.includes('om_prog_hb_1')));
    assert.equal(calls.some((c) => c.includes('/reactions')), false, 'working heartbeat must NOT swap Typing reaction');

    // Now let the blocking turn finish and deliver the terminal callback.
    releaseBlockingTurn();
    await handlerPromise;

    const finalCb = await turnJobs.getCallback!(`cb-${job.id}`);
    assert.ok(finalCb, 'expected terminal callback after blocking runTurn settles');
    const claimedAfter = await turnJobs.claimPendingCallbacks!(10);
    const claimedFinal = claimedAfter.find((c) => c.deliveryId === `cb-${job.id}`);
    assert.ok(claimedFinal);

    calls = [];
    const finalOutcome = await deliverChannelCallback(claimedFinal, {
      turnJobs,
      store,
      workerId: 'w-hb',
      fetchImpl: feishuFetch,
    });
    assert.equal(finalOutcome, 'delivered');
    assert.equal(isProgressMessageFinalized('om_prog_hb_1'), true);
    assert.ok(calls.some((c) => c.startsWith('PATCH ') && c.includes('om_prog_hb_1')));
    assert.ok(calls.some((c) => c.includes('/reactions')), 'terminal callback must swap Typing reaction');

    // Cross-replica late heartbeat guard: even with a DIFFERENT, un-finalized progressMessageId
    // (simulating another worker replica whose in-memory finalized set does not know about Replica B),
    // shared turnJobs state (completed job / terminal cb-${job.id}) MUST skip patching with 0 IM calls.
    calls = [];
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-hb-late-cross-replica',
      jobId: job.id,
      channelId: channel.id,
      platform: 'feishu',
      payload: { ...hbPayload, progressMessageId: 'om_prog_other_replica_unfinalized' },
    });
    const [claimedLate] = await turnJobs.claimPendingCallbacks!(1);
    const lateOutcome = await deliverChannelCallback(claimedLate!, {
      turnJobs,
      store,
      workerId: 'w-replica-a',
      fetchImpl: feishuFetch,
    });
    assert.equal(lateOutcome, 'delivered');
    assert.deepEqual(calls, [], 'cross-replica late heartbeat for settled job must be a complete no-op');

    // Non-heartbeat cardTone='working' callback (no cb-hb- prefix, no progressHeartbeat flag) must NOT be swallowed.
    calls = [];
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-normal-running-card',
      jobId: 'job-non-hb',
      channelId: channel.id,
      platform: 'feishu',
      payload: { chatId: 'oc_hb_chat', text: 'still running status', cardTone: 'working' },
    });
    const [claimedNormalWorking] = await turnJobs.claimPendingCallbacks!(1);
    const normalWorkingOutcome = await deliverChannelCallback(claimedNormalWorking!, {
      turnJobs,
      store,
      workerId: 'w-hb',
      fetchImpl: feishuFetch,
    });
    assert.equal(normalWorkingOutcome, 'delivered');
    assert.ok(calls.some((c) => c.startsWith('POST ') && c.includes('/messages')), 'non-heartbeat working card must still deliver');

    // Failed live working heartbeat updateMessage (and webhook heartbeat 500) must NOT fall back to sendMessage spam or enter DLQ.
    const liveFailCalls: string[] = [];
    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-hb-fail-live',
      jobId: 'job-still-live-1',
      channelId: channel.id,
      platform: 'feishu',
      payload: { ...hbPayload, progressMessageId: 'om_prog_live_fail' },
    });
    const [claimedLiveFail] = await turnJobs.claimPendingCallbacks!(1);
    const liveFailOutcome = await deliverChannelCallback(claimedLiveFail!, {
      turnJobs,
      store,
      workerId: 'w-hb',
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url.includes('tenant_access_token')) {
          return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-ok', expire: 7200 }), { status: 200 });
        }
        liveFailCalls.push(`${init?.method ?? 'GET'} ${url}`);
        return new Response(JSON.stringify({ code: 230001, msg: 'edit race' }), { status: 500 });
      },
    });
    assert.equal(liveFailOutcome, 'delivered');
    assert.equal(liveFailCalls.some((c) => c.startsWith('POST ') && c.includes('/messages')), false, 'heartbeat update failure must never fall back to sendMessage');

    await turnJobs.enqueueCallback!({
      deliveryId: 'cb-hb-webhook-fail',
      jobId: 'job-still-live-2',
      channelId: channel.id,
      platform: 'feishu',
      payload: { ...hbPayload, deliveryUrl: 'https://hook.example.test/hb' },
    });
    const [claimedWhHb] = await turnJobs.claimPendingCallbacks!(1);
    const whHbOutcome = await deliverChannelCallback(claimedWhHb!, {
      turnJobs,
      store,
      workerId: 'w-hb',
      fetchImpl: async () => new Response('err', { status: 500 }),
    });
    assert.equal(whHbOutcome, 'delivered', 'webhook heartbeat failure must fail open without retries or DLQ');
    assert.equal((await turnJobs.getMetricsSnapshot!()).queueDepth.callbacks_dlq, 0);
  });

  it('pollUntilSettled emits elapsed-time step heartbeats during silent long-running tool execution', async () => {
    let getCount = 0;
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-bridge-hb',
      title: 'Long step',
      engine: 'codex',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now,
      updatedAt: now,
      messages: [{ id: 'm1', role: 'user', text: '生成一部视频', createdAt: now }],
      artifacts: [],
      approvals: [],
    };
    const bridge = createCloudChannelBridgeMethods({
      isClosing: () => false,
      resolveOwnerSessionContext: async () => ({
        directory: '/tmp/test',
        createRuntime: () => ({}),
        manager: {
          get: async () => {
            getCount += 1;
            return { ...chat, state: getCount >= 5 ? 'idle' : 'running' };
          },
          list: async () => [],
          start: async () => chat,
          createAndStart: async () => chat,
          saveUploadedFile: async () => ({
            id: 'att-1',
            kind: 'image',
            assetId: 'a1',
            filename: 'f.png',
            mimeType: 'image/png',
            sizeBytes: 1,
          }),
          stop: async () => {},
          answer: async () => {},
          update: async () => {},
        },
      }),
      ensureOwnerTrackingActor: async () => undefined,
      runWithTrackingActor: async (_actor, _dir, fn) => fn(),
      digestChat: () => 'ok',
      pollIntervalMs: 12,
      pollTimeoutMs: 2_000,
      progressHeartbeatMilestonesMs: [20, 45],
    });

    const emittedSteps: string[] = [];
    const res = await bridge.runChannelSuperAgentTurn(
      { workspaceId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' },
      undefined,
      {
        title: 'Long step',
        text: '生成一部视频',
        requestId: 'req-bridge-hb',
        onProgress: async (step) => {
          if (step) emittedSteps.push(step);
        },
      },
    );
    assert.equal(res.state, 'idle');
    assert.ok(
      emittedSteps.some((s) => s.includes('仍在后台处理中')),
      `expected silent long-running poll to emit elapsed-time heartbeat step, got: ${JSON.stringify(emittedSteps)}`,
    );
  });
});
