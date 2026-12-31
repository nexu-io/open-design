import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Redis } from 'ioredis';
import { uuidForRequest } from '../../gateway/request-uuid.ts';
import { normalizeChannelConfig, type ChannelPairingRecord } from '../../shared/channels.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import { createCloudChannelBridgeMethods } from '../../src/channels/cloud-bridge-turn.ts';
import {
  createTurnJobConsumerHandler,
  createWorkerTurnJobBridge,
  runWithChannelInboundContext,
} from '../../src/channels/cloud-turn-job-bridge.ts';
import { requiredActionForJob } from '../../src/channels/cloud-turn-job-types.ts';
import { ChannelCredentialCipher } from '../../src/channels/crypto.ts';
import { buildChannelErrorOutbound } from '../../src/channels/error-presenter.ts';
import { createChannelGatewayManager } from '../../src/channels/gateway-manager.ts';
import { createChannelService } from '../../src/channels/service.ts';
import { createPgChannelStore } from '../../src/channels/stores/pg-store.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import {
  CALLBACK_RECEIPT_TTL_SEC,
  createInMemoryCloudTurnJobPort,
  createRedisCloudTurnJobPort,
  JOB_RECORD_TTL_SEC,
  TURN_JOB_REDIS_KEYS,
} from '../../src/channels/turn-job-port.ts';
import type {
  ActiveChannelTransport,
  ChannelCoordinatorPort,
  ChannelOwner,
  ChannelSyncMessage,
  DecryptedChannel,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { CloudError, isCloudError } from '../../src/contracts/errors.ts';
import { createChannelsAndOdiWiring } from '../../src/entrypoints/channels-odi-wiring.ts';
import { deliverChannelCallback } from '../../src/entrypoints/worker-channels.ts';
import { createRuntimeMutations } from '../../src/personal-agent/runtime-mutations.ts';

type FakeRedisInspection = {
  redis: Redis;
  strings: Map<string, { value: string; expiresAtMs?: number; lastTtlSec?: number }>;
  hashes: Map<string, { fields: Map<string, string>; expiresAtMs?: number; lastTtlSec?: number }>;
  lists: Map<string, string[]>;
  zsets: Map<string, Map<string, number>>;
  calls: Array<{ cmd: string; args: unknown[] }>;
};

/**
 * Faithful in-memory Redis double supporting strings, hashes, lists, sorted sets,
 * TTLs, and the exact named Lua scripts used by `createRedisCloudTurnJobPort`.
 */
function createFakeTurnJobRedis(): FakeRedisInspection {
  const strings = new Map<string, { value: string; expiresAtMs?: number; lastTtlSec?: number }>();
  const hashes = new Map<string, { fields: Map<string, string>; expiresAtMs?: number; lastTtlSec?: number }>();
  const lists = new Map<string, string[]>();
  const zsets = new Map<string, Map<string, number>>();
  const calls: Array<{ cmd: string; args: unknown[] }> = [];

  const pruneIfExpired = (key: string) => {
    const now = Date.now();
    const s = strings.get(key);
    if (s && s.expiresAtMs !== undefined && s.expiresAtMs <= now) strings.delete(key);
    const h = hashes.get(key);
    if (h && h.expiresAtMs !== undefined && h.expiresAtMs <= now) hashes.delete(key);
  };

  const getString = (key: string): string | null => {
    pruneIfExpired(key);
    return strings.get(key)?.value ?? null;
  };

  const setString = (key: string, value: string, ttlSec?: number) => {
    const entry: { value: string; expiresAtMs?: number; lastTtlSec?: number } = { value };
    if (ttlSec !== undefined) {
      entry.lastTtlSec = ttlSec;
      entry.expiresAtMs = Date.now() + ttlSec * 1000;
    }
    strings.set(key, entry);
  };

  const getHash = (key: string): Map<string, string> | null => {
    pruneIfExpired(key);
    return hashes.get(key)?.fields ?? null;
  };

  const ensureHash = (key: string): { fields: Map<string, string>; expiresAtMs?: number; lastTtlSec?: number } => {
    pruneIfExpired(key);
    let entry = hashes.get(key);
    if (!entry) {
      entry = { fields: new Map<string, string>() };
      hashes.set(key, entry);
    }
    return entry;
  };

  const hashToFlatArray = (key: string): string[] | null => {
    const h = getHash(key);
    if (!h || h.size === 0) return null;
    const out: string[] = [];
    for (const [k, v] of h.entries()) {
      out.push(k, v);
    }
    return out;
  };

  const expireHash = (key: string, ttlSec: number) => {
    const entry = hashes.get(key);
    if (entry) {
      entry.lastTtlSec = ttlSec;
      entry.expiresAtMs = Date.now() + ttlSec * 1000;
    }
  };

  const rpushList = (key: string, value: string) => {
    const list = lists.get(key) ?? [];
    list.push(value);
    lists.set(key, list);
  };

  const lpopList = (key: string): string | null => {
    const list = lists.get(key);
    if (!list || list.length === 0) return null;
    return list.shift() ?? null;
  };

  const lremList = (key: string, value: string) => {
    const list = lists.get(key);
    if (!list) return;
    lists.set(key, list.filter((item) => item !== value));
  };

  const zaddSet = (key: string, score: number, member: string) => {
    const z = zsets.get(key) ?? new Map<string, number>();
    z.set(member, score);
    zsets.set(key, z);
  };

  const zremSet = (key: string, member: string) => {
    zsets.get(key)?.delete(member);
  };

  const zrangeByScore = (key: string, maxScore: number, limit: number): string[] => {
    const z = zsets.get(key);
    if (!z) return [];
    return [...z.entries()]
      .filter(([, score]) => score <= maxScore)
      .sort((a, b) => a[1] - b[1])
      .slice(0, limit)
      .map(([member]) => member);
  };

  const redis = {
    status: 'ready',
    async get(key: string) {
      calls.push({ cmd: 'get', args: [key] });
      return getString(key);
    },
    async hgetall(key: string) {
      calls.push({ cmd: 'hgetall', args: [key] });
      const h = getHash(key);
      if (!h) return {};
      return Object.fromEntries(h.entries());
    },
    async zrangebyscore(key: string, _min: string | number, max: string | number, _lim?: string, _offset?: number, count?: number) {
      calls.push({ cmd: 'zrangebyscore', args: [key, _min, max, _lim, _offset, count] });
      return zrangeByScore(key, Number(max), count ?? 100);
    },
    async eval(script: string, numKeys: number, ...rest: (string | number)[]) {
      calls.push({ cmd: 'eval', args: [script.slice(0, 40), numKeys, ...rest] });
      const keys = rest.slice(0, numKeys).map(String);
      const argv = rest.slice(numKeys).map(String);

      if (script.includes('-- JOB_SUBMIT_LUA')) {
        const [idemKey, jobKey, queueKey, chatMapKey] = keys as [string, string, string, string];
        const [jobId, idempotencyKey, workspaceId, channelId, originSenderId, payloadJson, nowIso, maxAttempts, ttlRaw, jobPrefix, hasChatMap] = argv;
        const ttl = Number(ttlRaw);
        const existingId = getString(idemKey);
        if (existingId && getHash(`${jobPrefix}${existingId}`)) {
          if (hasChatMap === '1') setString(chatMapKey, existingId, ttl);
          return [0, existingId];
        }
        const entry = ensureHash(jobKey);
        entry.fields.set('id', jobId!);
        entry.fields.set('idempotencyKey', idempotencyKey!);
        entry.fields.set('workspaceId', workspaceId!);
        entry.fields.set('channelId', channelId!);
        entry.fields.set('payload', payloadJson!);
        entry.fields.set('status', 'queued');
        entry.fields.set('attempts', '0');
        entry.fields.set('maxAttempts', maxAttempts!);
        entry.fields.set('lastHeartbeatAt', nowIso!);
        if (originSenderId) entry.fields.set('originSenderId', originSenderId);
        expireHash(jobKey, ttl);
        setString(idemKey, jobId!, ttl);
        rpushList(queueKey, jobId!);
        if (hasChatMap === '1') setString(chatMapKey, jobId!, ttl);
        return [1, jobId!];
      }

      if (script.includes('-- JOB_REAP_LEASES_LUA')) {
        const [leasesKey, processingKey, queueKey] = keys as [string, string, string];
        const [nowMsRaw, nowIso, jobPrefix, defaultMaxRaw, ttlRaw, batchRaw] = argv;
        const expired = zrangeByScore(leasesKey, Number(nowMsRaw), Number(batchRaw));
        const ttl = Number(ttlRaw);
        let reaped = 0;
        for (const jobId of expired) {
          zremSet(leasesKey, jobId);
          lremList(processingKey, jobId);
          const jobKey = `${jobPrefix}${jobId}`;
          const h = getHash(jobKey);
          if (h && h.get('status') === 'running') {
            const attempts = Number(h.get('attempts') ?? '1');
            const maxAttempts = Number(h.get('maxAttempts') ?? defaultMaxRaw);
            h.delete('leaseExpiresAt');
            h.set('lastHeartbeatAt', nowIso!);
            if (attempts >= maxAttempts) {
              h.set('status', 'failed');
              h.set('error', `Turn job lease expired after ${attempts} attempt(s)`);
            } else {
              h.set('status', 'queued');
              rpushList(queueKey, jobId);
            }
            expireHash(jobKey, ttl);
            reaped += 1;
          }
        }
        return reaped;
      }

      if (script.includes('-- JOB_CLAIM_LUA')) {
        const [queueKey, processingKey, leasesKey] = keys as [string, string, string];
        const [jobPrefix, nowIso, leaseScoreRaw, leaseExpIso, ttlRaw] = argv;
        const ttl = Number(ttlRaw);
        const leaseScore = Number(leaseScoreRaw);
        while (true) {
          const jobId = lpopList(queueKey);
          if (!jobId) return null;
          const jobKey = `${jobPrefix}${jobId}`;
          const h = getHash(jobKey);
          if (h && h.get('status') === 'queued') {
            rpushList(processingKey, jobId);
            zaddSet(leasesKey, leaseScore, jobId);
            h.set('attempts', String(Number(h.get('attempts') ?? '0') + 1));
            h.set('status', 'running');
            h.set('lastHeartbeatAt', nowIso!);
            h.set('leaseExpiresAt', leaseExpIso!);
            expireHash(jobKey, ttl);
            return hashToFlatArray(jobKey);
          }
        }
      }

      if (script.includes('-- JOB_HEARTBEAT_LUA')) {
        const [jobKey, leasesKey] = keys as [string, string];
        const [jobId, nowIso, leaseScoreRaw, leaseExpIso, ttlRaw] = argv;
        const h = getHash(jobKey);
        if (!h) return 0;
        if (h.get('status') !== 'running') return 0;
        h.set('lastHeartbeatAt', nowIso!);
        h.set('leaseExpiresAt', leaseExpIso!);
        expireHash(jobKey, Number(ttlRaw));
        zaddSet(leasesKey, Number(leaseScoreRaw), jobId!);
        return 1;
      }

      if (script.includes('-- JOB_FINALIZE_LUA')) {
        const [jobKey, queueKey, processingKey, leasesKey] = keys as [string, string, string, string];
        const [jobId, nextStatus, nowIso, hasResult, resultJson, hasError, errorText, ttlRaw] = argv;
        const h = getHash(jobKey);
        if (!h) return null;
        lremList(queueKey, jobId!);
        lremList(processingKey, jobId!);
        zremSet(leasesKey, jobId!);
        h.delete('leaseExpiresAt');
        if (h.get('status') === 'cancelled' && nextStatus !== 'cancelled') {
          expireHash(jobKey, Number(ttlRaw));
          return hashToFlatArray(jobKey);
        }
        h.set('status', nextStatus!);
        h.set('lastHeartbeatAt', nowIso!);
        if (hasResult === '1') h.set('result', resultJson!);
        if (hasError === '1') h.set('error', errorText!);
        expireHash(jobKey, Number(ttlRaw));
        return hashToFlatArray(jobKey);
      }

      if (script.includes('-- JOB_REQUEUE_LUA')) {
        const [jobKey, queueKey, processingKey, leasesKey] = keys as [string, string, string, string];
        const [jobId, nowIso, hasPayload, payloadJson, ttlRaw] = argv;
        const h = getHash(jobKey);
        if (!h || h.get('status') !== 'running') return null;
        lremList(processingKey, jobId!);
        zremSet(leasesKey, jobId!);
        h.delete('leaseExpiresAt');
        const nextAttempts = Math.max(0, Number(h.get('attempts') ?? '1') - 1);
        h.set('status', 'queued');
        h.set('attempts', String(nextAttempts));
        h.set('lastHeartbeatAt', nowIso!);
        if (hasPayload === '1') h.set('payload', payloadJson!);
        expireHash(jobKey, Number(ttlRaw));
        rpushList(queueKey, jobId!);
        return hashToFlatArray(jobKey);
      }

      if (script.includes('-- CB_ENQUEUE_LUA')) {
        const [itemKey, dueKey] = keys as [string, string];
        const [deliveryId, jobId, channelId, originSenderId, maxAttempts, nowMsRaw, nowIso, payloadJson, ttlRaw] = argv;
        if (getHash(itemKey)) return hashToFlatArray(itemKey);
        const entry = ensureHash(itemKey);
        entry.fields.set('deliveryId', deliveryId!);
        entry.fields.set('jobId', jobId!);
        entry.fields.set('channelId', channelId!);
        entry.fields.set('status', 'pending');
        entry.fields.set('attempts', '0');
        entry.fields.set('maxAttempts', maxAttempts!);
        entry.fields.set('payload', payloadJson!);
        entry.fields.set('updatedAt', nowIso!);
        if (originSenderId) entry.fields.set('originSenderId', originSenderId);
        expireHash(itemKey, Number(ttlRaw));
        zaddSet(dueKey, Number(nowMsRaw), deliveryId!);
        return hashToFlatArray(itemKey);
      }

      if (script.includes('-- CB_CLAIM_LUA')) {
        const [itemKey, dueKey] = keys as [string, string];
        const [deliveryId, nowMsRaw, nowIso, lockTtlRaw, leaseToken, ttlRaw, defaultMaxRaw] = argv;
        const h = getHash(itemKey);
        if (!h) {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        const nowMs = Number(nowMsRaw);
        const st = h.get('status');
        if (st === 'delivered' || st === 'failed') {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        let eligible = false;
        if (st === 'pending') {
          eligible = Number(h.get('nextAttemptAtMs') ?? '0') <= nowMs;
        } else if (st === 'delivering') {
          eligible = Number(h.get('leaseExpiresAtMs') ?? '0') <= nowMs;
        }
        if (!eligible) return null;
        const attempts = Number(h.get('attempts') ?? '0') || 0;
        const storedMax = Number(h.get('maxAttempts') ?? '');
        const maxAttempts = Math.max(
          1,
          Number.isFinite(storedMax) && storedMax > 0 ? storedMax : (Number(defaultMaxRaw) || 5),
        );
        if (attempts >= maxAttempts) {
          h.delete('payload');
          h.delete('nextAttemptAtMs');
          h.delete('leaseToken');
          h.delete('leaseExpiresAtMs');
          h.set('status', 'failed');
          h.set('error', 'callback_lease_attempts_exhausted');
          h.set('updatedAt', nowIso!);
          expireHash(itemKey, Number(ttlRaw));
          zremSet(dueKey, deliveryId!);
          return null;
        }
        const leaseExpMs = nowMs + Number(lockTtlRaw);
        h.set('attempts', String(attempts + 1));
        h.delete('nextAttemptAtMs');
        h.set('status', 'delivering');
        h.set('leaseToken', leaseToken!);
        h.set('leaseExpiresAtMs', String(leaseExpMs));
        h.set('updatedAt', nowIso!);
        expireHash(itemKey, Number(ttlRaw));
        zaddSet(dueKey, leaseExpMs, deliveryId!);
        return hashToFlatArray(itemKey);
      }

      if (script.includes('-- CB_COMPLETE_LUA')) {
        const [itemKey, dueKey] = keys as [string, string];
        const [deliveryId, nextStatus, nowIso, expectedToken, errorText, ttlRaw] = argv;
        const h = getHash(itemKey);
        if (!h) {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        const st = h.get('status');
        if (st === 'delivered' || st === 'failed') {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        if (expectedToken) {
          if (st !== 'delivering' || (h.get('leaseToken') ?? '') !== expectedToken) {
            return null;
          }
        }
        h.delete('payload');
        h.delete('nextAttemptAtMs');
        h.delete('leaseToken');
        h.delete('leaseExpiresAtMs');
        h.delete('error');
        h.set('status', nextStatus!);
        h.set('updatedAt', nowIso!);
        if (nextStatus === 'failed' && errorText) h.set('error', errorText);
        expireHash(itemKey, Number(ttlRaw));
        zremSet(dueKey, deliveryId!);
        return hashToFlatArray(itemKey);
      }

      if (script.includes('-- CB_RETRY_LUA')) {
        const [itemKey, dueKey] = keys as [string, string];
        const [deliveryId, errorText, nowMsRaw, nowIso, expectedToken, maxOverrideRaw, baseMsRaw, maxMsRaw, explicitNextRaw, ttlRaw] = argv;
        const h = getHash(itemKey);
        if (!h) {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        const st = h.get('status');
        if (st === 'delivered' || st === 'failed') {
          zremSet(dueKey, deliveryId!);
          return null;
        }
        if (expectedToken) {
          if (st !== 'delivering' || (h.get('leaseToken') ?? '') !== expectedToken) {
            return null;
          }
        }
        const attempts = Number(h.get('attempts') ?? '0');
        const storedMax = Number(h.get('maxAttempts') ?? '5');
        const maxAttempts = Math.max(1, maxOverrideRaw ? Number(maxOverrideRaw) : storedMax);
        h.delete('leaseToken');
        h.delete('leaseExpiresAtMs');
        h.set('maxAttempts', String(maxAttempts));
        h.set('error', errorText!);
        h.set('updatedAt', nowIso!);
        if (attempts >= maxAttempts) {
          h.delete('payload');
          h.delete('nextAttemptAtMs');
          h.set('status', 'failed');
          expireHash(itemKey, Number(ttlRaw));
          zremSet(dueKey, deliveryId!);
        } else {
          const nowMs = Number(nowMsRaw);
          let nextAtMs = explicitNextRaw ? Number(explicitNextRaw) : Number.NaN;
          if (!Number.isFinite(nextAtMs)) {
            const safeBase = Math.max(1, Number(baseMsRaw) || 1000);
            const safeMax = Math.max(safeBase, Number(maxMsRaw) || 30000);
            const exp = Math.max(0, attempts - 1);
            nextAtMs = nowMs + Math.min(safeMax, safeBase * (2 ** exp));
          }
          h.set('status', 'pending');
          h.set('nextAttemptAtMs', String(nextAtMs));
          expireHash(itemKey, Number(ttlRaw));
          zaddSet(dueKey, nextAtMs, deliveryId!);
        }
        return hashToFlatArray(itemKey);
      }

      throw new Error(`Unhandled Lua script in fake Redis: ${script.slice(0, 80)}`);
    },
  } as unknown as Redis;

  return { redis, strings, hashes, lists, zsets, calls };
}

function makeTestChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  return {
    id: 'ch-p0-1',
    workspaceId: '11111111-1111-4111-8111-111111111111',
    ownerId: '22222222-2222-4222-8222-222222222222',
    platform: 'feishu',
    name: 'P0 Test Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_allowed_1', 'ou_allowed_2'],
    }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: { botId: 'bot-1', botName: 'Odi' },
    status: 'connected',
    lastError: null,
    lastConnectedAt: now,
    lastEventAt: null,
    createdAt: now,
    updatedAt: now,
    credentials: { appId: 'cli_test_p0', appSecret: 'sec_test_p0_12345' },
    ...overrides,
  };
}

// =========================================================================
// A8: Keep queue job IDs separate from Pilot session IDs & cancellation
// =========================================================================
test('A8: runner.runTurn and startAsyncSession derive deterministic Pilot chatId separate from job.id, map chatId->jobId in Redis, and cancel queued jobs by real jobId', async () => {
  const fake = createFakeTurnJobRedis();
  const port = createRedisCloudTurnJobPort(fake.redis);
  const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 2_000, asyncTimeoutMs: 5_000, asyncPollIntervalMs: 20 });
  const owner: ChannelOwner = { workspaceId: 'ws-a8', ownerId: 'owner-a8' };

  const directReqId = 'ch-direct-a8-001';
  const expectedDirectChatId = uuidForRequest('og-chat', directReqId);
  const startedDirect = await bridge.runner.runTurn(owner, {
    channelId: 'ch-a8',
    title: 'Direct turn',
    text: 'Build a puzzle game',
    requestId: directReqId,
    inboundContext: {
      platform: 'feishu',
      chatId: 'oc_1',
      threadKey: 'oc_1',
      senderId: 'ou_a8',
      chatType: 'group',
    },
  });

  assert.equal(startedDirect.chatId, expectedDirectChatId);
  const mappedDirectJob = await port.getJobByChatId!(expectedDirectChatId);
  assert.ok(mappedDirectJob);
  assert.notEqual(mappedDirectJob.id, expectedDirectChatId, 'Queue job ID must remain distinct from Pilot chatId');
  assert.equal(mappedDirectJob.status, 'queued');
  assert.equal(
    fake.strings.get(`${TURN_JOB_REDIS_KEYS.JOB_CHAT_PREFIX}${expectedDirectChatId}`)?.lastTtlSec,
    JOB_RECORD_TTL_SEC,
  );

  // Stopping by Pilot chatId cancels the queued turn job by real jobId AND enqueues abort_turn with Pilot chatId
  await bridge.runner.stopTurn(owner, expectedDirectChatId);
  const cancelledDirect = await port.getJob!(mappedDirectJob.id);
  assert.equal(cancelledDirect?.status, 'cancelled');

  // Next claimed job must be the abort_turn (NOT the cancelled run_turn), carrying the real Pilot chatId
  const nextClaimed = await port.claimNextJob!();
  assert.ok(nextClaimed);
  assert.deepEqual(nextClaimed.payload, { kind: 'abort_turn', owner, chatId: expectedDirectChatId });
  await port.completeJob!(nextClaimed.id, true);

  // Same guarantee for pa_start_async + sessions.stopSession
  const paReqId = 'pa-async-a8-002';
  const expectedPaChatId = uuidForRequest('og-chat', paReqId);
  const startedPa = await bridge.sessions.startAsyncSession!(
    owner,
    {
      channelId: 'ch-a8',
      title: 'Async Odi',
      text: 'Design a poster',
      requestId: paReqId,
    },
    async () => {},
  );
  assert.equal(startedPa.chatId, expectedPaChatId);
  const mappedPaJob = await port.getJobByChatId!(expectedPaChatId);
  assert.ok(mappedPaJob);
  assert.notEqual(mappedPaJob.id, expectedPaChatId);

  // Start stopSession while pa_start_async is still queued: it cancels mappedPaJob by real jobId
  // before submitting pa_stop_session, so the consumer skips mappedPaJob and only runs stopSession.
  const stoppedPilotIds: string[] = [];
  const stopPromise = bridge.sessions.stopSession(owner, expectedPaChatId);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((await port.getJob!(mappedPaJob.id))?.status, 'cancelled');

  const consumer = port.startConsumer!(
    createTurnJobConsumerHandler({
      turnJobs: port,
      routerDeps: {
        store: { upsertSession: async () => ({}) as never } as never,
        coordinator: createLocalChannelCoordinator(),
        runner: bridge.runner,
        publicOrigin: 'https://cloud.example.test',
      },
      runner: {
        runTurn: async () => { throw new Error('must not run cancelled turn'); },
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async () => null,
      },
      sessions: {
        listSessions: async () => [],
        inspectSession: async () => null,
        searchSessions: async () => [],
        createAndRunSession: async () => { throw new Error('must not run cancelled pa_start_async'); },
        sendToSession: async () => { throw new Error('unused'); },
        stopSession: async (_o, chatId) => { stoppedPilotIds.push(chatId); },
        answerSessionApproval: async () => { throw new Error('unused'); },
        renameSession: async () => true,
      },
    }),
    { pollIntervalMs: 15 },
  );
  try {
    await stopPromise;
    assert.equal((await port.getJob!(mappedPaJob.id))?.status, 'cancelled');
    assert.deepEqual(stoppedPilotIds, [expectedPaChatId]);
  } finally {
    await consumer.stop();
  }
});

// =========================================================================
// A9: Live Pilot state for direct channel commands (`runner.getChat`)
// =========================================================================
test('A9: worker runner.getChat round-trips get_chat with read authorization and returns live Pilot artifacts/approvals or null', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 2_000 });
  const owner: ChannelOwner = { workspaceId: 'ws-a9', ownerId: 'owner-a9' };

  assert.equal(requiredActionForJob({ kind: 'get_chat', owner, chatId: 'pilot-chat-1' }), 'read');

  const authActions: string[] = [];
  const consumer = port.startConsumer!(
    createTurnJobConsumerHandler({
      turnJobs: port,
      routerDeps: {
        store: { upsertSession: async () => ({}) as never } as never,
        coordinator: createLocalChannelCoordinator(),
        runner: bridge.runner,
        publicOrigin: 'https://cloud.example.test',
      },
      authorizeActor: async (_owner, _event, action) => {
        authActions.push(action);
        return { allowed: true };
      },
      runner: {
        runTurn: async () => { throw new Error('unused'); },
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async (_o, chatId) => {
          if (chatId === 'pilot-chat-live') {
            return {
              chatId,
              state: 'waiting',
              assistantText: 'Ready for approval',
              artifacts: [{ id: 'art-1', kind: 'game-project', projectId: 'proj-game-1', title: 'Space Invaders' }],
              approvals: [{ id: 'appr-1', title: 'Generate sprite sheet', estimatedCredits: 12 }],
            };
          }
          return null;
        },
      },
      sessions: {} as never,
    }),
    { pollIntervalMs: 15 },
  );
  try {
    const live = await bridge.runner.getChat(owner, 'pilot-chat-live');
    assert.ok(live);
    assert.equal(live.chatId, 'pilot-chat-live');
    assert.equal(live.state, 'waiting');
    assert.equal(live.artifacts.length, 1);
    assert.equal(live.artifacts[0]?.projectId, 'proj-game-1');
    assert.equal(live.approvals.length, 1);
    assert.equal(live.approvals[0]?.id, 'appr-1');

    const missing = await bridge.runner.getChat(owner, 'pilot-chat-missing');
    assert.equal(missing, null);
    assert.deepEqual(authActions, ['read', 'read']);
  } finally {
    await consumer.stop();
  }
});

// =========================================================================
// A10: Reject follow-ups on busy chats + error-presenter CHAT_BUSY mapping
// =========================================================================
test('A10: busy running/waiting chats throw 409 CHAT_BUSY, absent chats still create, and error-presenter maps CHAT_BUSY cleanly', async () => {
  const validOwner = {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
  };

  for (const busyState of ['running', 'waiting'] as const) {
    let createCalls = 0;
    const manager = {
      start: async () => { throw new Error('CHAT_BUSY_UNDERLYING'); },
      get: async (chatId: string) => ({
        id: chatId,
        title: 'Active task',
        state: busyState,
        messages: [{ role: 'assistant', text: 'Previous turn text that must not be echoed as new reply' }],
        artifacts: [],
        approvals: [],
        updatedAt: new Date().toISOString(),
      }),
      list: async () => [],
      createAndStart: async () => {
        createCalls += 1;
        throw new Error('must not create');
      },
      saveUploadedFile: async () => ({ id: 'u1', kind: 'file' }),
      stop: async () => {},
      answer: async () => ({}),
      update: async () => ({}),
    } as never;

    const bridge = createCloudChannelBridgeMethods({
      isClosing: () => false,
      resolveOwnerSessionContext: async () => ({ directory: '/tmp', manager, createRuntime: () => ({}) }),
      ensureOwnerTrackingActor: async () => undefined,
      runWithTrackingActor: async (_a, _d, fn) => fn(),
      digestChat: () => 'digest',
    });

    let caught: unknown;
    try {
      await bridge.runChannelSuperAgentTurn(validOwner, undefined, {
        chatId: `chat-${busyState}`,
        title: 'Follow up',
        text: 'Change the background color',
        requestId: `req-${busyState}`,
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(isCloudError(caught), `Expected CloudError for ${busyState} chat`);
    assert.equal(caught.status, 409);
    assert.equal(caught.details?.errorCode, 'CHAT_BUSY');
    assert.equal(caught.details?.chatId, `chat-${busyState}`);
    assert.equal(createCalls, 0);

    // error-presenter maps CHAT_BUSY into a clean warning card with direct /agent/<chatId> link
    for (const platform of ['feishu', 'discord', 'slack'] as const) {
      const outbound = buildChannelErrorOutbound({
        platform,
        chatId: 'oc_busy',
        isZh: false,
        publicOrigin: 'https://cloud.example.test',
        error: caught,
      });
      assert.equal(outbound.cardTone, 'approval');
      assert.equal(outbound.footer, 'Code: CHAT_BUSY');
      assert.equal(outbound.contextMeta?.errorCode, 'CONCURRENCY_LIMITED');
      assert.equal(outbound.contextMeta?.detailErrorCode, 'CHAT_BUSY');
      assert.ok(
        outbound.links?.some((l) => l.url === `https://cloud.example.test/agent/chat-${busyState}`),
        `Expected direct task link for ${platform}`,
      );
      assert.equal(outbound.text.includes('CHAT_BUSY_UNDERLYING'), false);
    }
  }

  // Absent chat confirmed by manager.get failure still falls back to createAndStart
  let createdFresh = 0;
  const absentManager = {
    start: async () => { throw new Error('not found'); },
    get: async (chatId: string) => {
      if (chatId === 'chat-missing') throw new Error('missing');
      return {
        id: chatId,
        title: 'Recovered',
        state: 'idle',
        messages: [{ role: 'assistant', text: 'Freshly created!' }],
        artifacts: [],
        approvals: [],
        updatedAt: new Date().toISOString(),
      };
    },
    list: async () => [],
    createAndStart: async () => {
      createdFresh += 1;
      return {
        id: 'chat-created-new',
        title: 'Recovered',
        state: 'idle',
        messages: [{ role: 'assistant', text: 'Freshly created!' }],
        artifacts: [],
        approvals: [],
        updatedAt: new Date().toISOString(),
      };
    },
    saveUploadedFile: async () => ({ id: 'u1', kind: 'file' }),
    stop: async () => {},
    answer: async () => ({}),
    update: async () => ({}),
  } as never;

  const absentBridge = createCloudChannelBridgeMethods({
    isClosing: () => false,
    resolveOwnerSessionContext: async () => ({ directory: '/tmp', manager: absentManager, createRuntime: () => ({}) }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_a, _d, fn) => fn(),
    digestChat: () => 'digest',
  });
  const recovered = await absentBridge.runChannelSuperAgentTurn(validOwner, undefined, {
    chatId: 'chat-missing',
    title: 'Recovered',
    text: 'Hello again',
    requestId: 'req-absent-1',
  });
  assert.equal(createdFresh, 1);
  assert.equal(recovered.chatId, 'chat-created-new');
  assert.equal(recovered.assistantText, 'Freshly created!');
});

// =========================================================================
// A11: Keep running tasks open past polling deadline / shutdown
// =========================================================================
test('A11: pollUntilSettled throws TURN_STILL_RUNNING on shutdown and TURN_POLL_TIMEOUT on deadline; consumer requeues cleanly on shutdown and sends continue-in-web notice on timeout', async () => {
  const validOwner = {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
  };

  // 1. pollUntilSettled throws retryable TURN_STILL_RUNNING when server is shutting down
  let closing = false;
  let pollCalls = 0;
  const foreverRunningManager = {
    start: async () => ({ id: 'chat-long', title: 'Long', state: 'running', messages: [], artifacts: [], approvals: [], updatedAt: new Date().toISOString() }),
    createAndStart: async () => ({ id: 'chat-long', title: 'Long', state: 'running', messages: [], artifacts: [], approvals: [], updatedAt: new Date().toISOString() }),
    get: async (chatId: string) => {
      pollCalls += 1;
      if (pollCalls >= 2) closing = true;
      return { id: chatId, title: 'Long', state: 'running', messages: [], artifacts: [], approvals: [], updatedAt: new Date().toISOString() };
    },
    list: async () => [],
    saveUploadedFile: async () => ({ id: 'u1', kind: 'file' }),
    stop: async () => {},
    answer: async () => ({}),
    update: async () => ({}),
  };

  const shutdownBridge = createCloudChannelBridgeMethods({
    isClosing: () => closing,
    resolveOwnerSessionContext: async () => ({ directory: '/tmp', manager: foreverRunningManager as never, createRuntime: () => ({}) }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_a, _d, fn) => fn(),
    digestChat: () => 'digest',
    pollTimeoutMs: 5_000,
    pollIntervalMs: 10,
  });

  await assert.rejects(
    () =>
      shutdownBridge.runChannelSuperAgentTurn(validOwner, undefined, {
        title: 'Long task',
        text: 'Generate 3D level',
        requestId: 'req-shutdown-1',
      }),
    (err: unknown) =>
      isCloudError(err)
      && err.status === 503
      && err.retryable === true
      && err.details?.errorCode === 'TURN_STILL_RUNNING'
      && err.details?.chatId === 'chat-long',
  );

  // startChannelSuperAgentTurnAsync must NOT call onSettled during shutdown
  closing = false;
  pollCalls = 0;
  let settledOnShutdown = 0;
  await shutdownBridge.startChannelSuperAgentTurnAsync(
    validOwner,
    undefined,
    { title: 'Async shutdown', text: 'Work', requestId: 'req-async-shutdown' },
    async () => { settledOnShutdown += 1; },
  );
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(settledOnShutdown, 0, 'Shutdown must leave running async task open rather than settling it');

  // 2. pollUntilSettled throws TURN_POLL_TIMEOUT on deadline expiry (never returning running snapshot)
  const timeoutBridge = createCloudChannelBridgeMethods({
    isClosing: () => false,
    resolveOwnerSessionContext: async () => ({
      directory: '/tmp',
      manager: {
        ...foreverRunningManager,
        get: async (chatId: string) => ({
          id: chatId,
          title: 'Slow task',
          state: 'running',
          messages: [],
          artifacts: [],
          approvals: [],
          updatedAt: new Date().toISOString(),
        }),
      } as never,
      createRuntime: () => ({}),
    }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_a, _d, fn) => fn(),
    digestChat: () => 'digest',
    pollTimeoutMs: 35,
    pollIntervalMs: 10,
  });

  await assert.rejects(
    () =>
      timeoutBridge.runChannelSuperAgentTurn(validOwner, undefined, {
        title: 'Slow task',
        text: 'Render 4K video',
        requestId: 'req-timeout-1',
      }),
    (err: unknown) =>
      isCloudError(err)
      && err.status === 504
      && err.details?.errorCode === 'TURN_POLL_TIMEOUT'
      && err.details?.chatId === 'chat-long',
  );

  // 3. Consumer pa_start_async on TURN_STILL_RUNNING requeues job without consuming cb-${job.id},
  //    and a second replica resumes observation and delivers the completed reply!
  const port = createInMemoryCloudTurnJobPort();
  const jobShutdown = await port.submit({
    idempotencyKey: 'pa:async:req-a11-handoff',
    workspaceId: 'ws-a11',
    channelId: 'ch-a11',
    originSenderId: 'ou_a11',
    payload: {
      kind: 'pa_start_async',
      owner: { workspaceId: 'ws-a11', ownerId: 'owner-a11' },
      input: {
        title: 'Long Odi',
        text: 'Build a game',
        requestId: 'req-a11-handoff',
        channelId: 'ch-a11',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_a11',
          threadKey: 'oc_a11',
          senderId: 'ou_a11',
          chatType: 'dm',
        },
      },
    },
  });

  const replica1Handler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: { upsertSession: async () => ({}) as never } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as never,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => {
        throw new CloudError('SERVICE_UNAVAILABLE', 'shutting down', {
          status: 503,
          retryable: true,
          details: { errorCode: 'TURN_STILL_RUNNING', chatId: 'pilot-handoff-1' },
        });
      },
      sendToSession: async () => { throw new Error('unused'); },
      stopSession: async () => {},
      answerSessionApproval: async () => { throw new Error('unused'); },
      renameSession: async () => true,
    },
  });

  const claimedByReplica1 = (await port.claimNextJob!())!;
  await replica1Handler(claimedByReplica1);
  await new Promise((r) => setTimeout(r, 40));

  const afterReplica1Shutdown = await port.getJob!(jobShutdown.id);
  assert.equal(afterReplica1Shutdown?.status, 'queued', 'Job must be re-queued on shutdown TURN_STILL_RUNNING');
  assert.equal(await port.getCallback!(`cb-${jobShutdown.id}`), null, 'cb-${job.id} must NOT be consumed on shutdown');

  // Replica 2 claims the re-queued job and resumes via runner.getChat without restarting the turn
  let createCallsReplica2 = 0;
  const replica2Handler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: { upsertSession: async () => ({}) as never } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as never,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async (_o, chatId) => ({
        chatId,
        state: 'idle',
        assistantText: 'Finished cleanly on replica 2!',
        artifacts: [],
        approvals: [],
      }),
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => {
        createCallsReplica2 += 1;
        throw new Error('must resume existing chat instead of restarting');
      },
      sendToSession: async () => { throw new Error('unused'); },
      stopSession: async () => {},
      answerSessionApproval: async () => { throw new Error('unused'); },
      renameSession: async () => true,
    },
    asyncPollIntervalMs: 10,
  });

  const claimedByReplica2 = (await port.claimNextJob!())!;
  assert.equal(claimedByReplica2.id, jobShutdown.id);
  await replica2Handler(claimedByReplica2);
  for (let i = 0; i < 30 && (await port.getJob!(jobShutdown.id))?.status !== 'completed'; i += 1) {
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(createCallsReplica2, 0);
  assert.equal((await port.getJob!(jobShutdown.id))?.status, 'completed');
  const finalCb = await port.getCallback!(`cb-${jobShutdown.id}`);
  assert.ok(finalCb);
  assert.match((finalCb.payload as OutboundChannelMessage).text, /Finished cleanly on replica 2!/);

  // 4. Consumer pa_start_async on TURN_POLL_TIMEOUT sends explicit timeout/continue-in-web notice with /agent/<chatId>
  const jobTimeout = await port.submit({
    idempotencyKey: 'pa:async:req-a11-timeout',
    workspaceId: 'ws-a11',
    channelId: 'ch-a11',
    originSenderId: 'ou_a11',
    payload: {
      kind: 'pa_start_async',
      owner: { workspaceId: 'ws-a11', ownerId: 'owner-a11' },
      input: {
        title: 'Very long Odi',
        text: 'Render feature film',
        requestId: 'req-a11-timeout',
        channelId: 'ch-a11',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_a11',
          threadKey: 'oc_a11',
          senderId: 'ou_a11',
          chatType: 'dm',
        },
      },
    },
  });
  const timeoutHandler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: { upsertSession: async () => ({}) as never } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as never,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => {
        throw new CloudError('TIMEOUT', 'polling deadline exceeded', {
          status: 504,
          retryable: false,
          details: { errorCode: 'TURN_POLL_TIMEOUT', chatId: 'pilot-timeout-99' },
        });
      },
      sendToSession: async () => { throw new Error('unused'); },
      stopSession: async () => {},
      answerSessionApproval: async () => { throw new Error('unused'); },
      renameSession: async () => true,
    },
  });
  const claimedTimeout = (await port.claimNextJob!())!;
  await timeoutHandler(claimedTimeout);
  for (let i = 0; i < 30 && (await port.getJob!(jobTimeout.id))?.status !== 'failed'; i += 1) {
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal((await port.getJob!(jobTimeout.id))?.status, 'failed');
  const timeoutCb = await port.getCallback!(`cb-${jobTimeout.id}`);
  assert.ok(timeoutCb);
  const timeoutOutbound = timeoutCb.payload as OutboundChannelMessage;
  assert.equal(timeoutOutbound.cardTone, 'approval');
  assert.equal(timeoutOutbound.footer, 'Code: TURN_POLL_TIMEOUT');
  assert.ok(
    timeoutOutbound.links?.some((l) => l.url === 'https://cloud.example.test/agent/pilot-timeout-99'),
    `Expected /agent/<chatId> continue-in-web link, got: ${JSON.stringify(timeoutOutbound.links)}`,
  );
  assert.ok(
    timeoutOutbound.links?.some((l) => l.url === 'https://cloud.example.test/odi'),
    'Expected /odi link on pa_start_async timeout notice',
  );
});

// =========================================================================
// A12: Propagate channel revocation across Redis queue & callback boundary
// =========================================================================
test('A12: service.update/remove publish revoke sync events, consumer drops/aborts revoked turns, and worker drops revoked callbacks without sendMessage', async () => {
  // 1. service.update (disable, remove sender) & service.remove publish revoke sync events
  const coordinator = createLocalChannelCoordinator();
  const syncEvents: ChannelSyncMessage[] = [];
  await coordinator.subscribeSync((msg) => syncEvents.push(msg));

  let storedChannel = makeTestChannel();
  const owner: ChannelOwner = { workspaceId: storedChannel.workspaceId, ownerId: storedChannel.ownerId };
  const service = createChannelService({
    store: {
      getByOwner: async () => storedChannel,
      update: async (_o: ChannelOwner, _id: string, patch: Partial<DecryptedChannel>) => {
        storedChannel = {
          ...storedChannel,
          ...patch,
          config: patch.config ?? storedChannel.config,
          credentials: patch.credentials ?? storedChannel.credentials,
        };
        return storedChannel;
      },
      delete: async () => true,
      listPairings: async () => [],
    } as never,
    coordinator,
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });

  // Remove sender 'ou_allowed_2' while channel stays enabled -> revoke(principal) + reload
  await service.update(owner, storedChannel.id, {
    config: { allowedSenders: ['ou_allowed_1'] },
  });
  assert.deepEqual(syncEvents, [
    { channelId: storedChannel.id, action: 'revoke', workspaceId: owner.workspaceId, principal: 'ou_allowed_2' },
    { channelId: storedChannel.id, action: 'reload', workspaceId: owner.workspaceId },
  ]);

  // Disable channel -> revoke
  syncEvents.length = 0;
  await service.update(owner, storedChannel.id, { enabled: false });
  assert.deepEqual(syncEvents, [
    { channelId: storedChannel.id, action: 'revoke', workspaceId: owner.workspaceId },
  ]);

  // Delete channel -> revoke
  syncEvents.length = 0;
  await service.remove(owner, storedChannel.id);
  assert.deepEqual(syncEvents, [
    { channelId: storedChannel.id, action: 'revoke', workspaceId: owner.workspaceId },
  ]);

  // 2. API consumer drops queued turn when sender was removed from allowedSenders OR channel disabled
  const port = createInMemoryCloudTurnJobPort();
  let liveChannel: DecryptedChannel | null = makeTestChannel({
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_allowed_1'],
    }),
  });
  let runTurnCalls = 0;
  const abortedChats: string[] = [];

  const consumerHandler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: {
        getByIdPublic: async () => liveChannel,
        upsertSession: async () => ({}) as never,
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as never,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => {
        runTurnCalls += 1;
        return { chatId: 'pilot-mid-revoke', state: 'running', assistantText: '', artifacts: [], approvals: [] };
      },
      stopTurn: async (_o, chatId) => { abortedChats.push(chatId); },
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => ({ chatId: 'pilot-mid-revoke', state: 'running', assistantText: '', artifacts: [], approvals: [] }),
    },
    sessions: {} as never,
    asyncPollIntervalMs: 10,
  });

  // Sender 'ou_revoked' is not in allowedSenders -> dropped before runner.runTurn, 0 callbacks
  const revokedSenderJob = await port.submit({
    idempotencyKey: 'req-revoked-sender',
    workspaceId: owner.workspaceId,
    channelId: liveChannel.id,
    originSenderId: 'ou_revoked',
    payload: {
      kind: 'run_turn',
      owner,
      input: {
        channelId: liveChannel.id,
        title: 'Revoked sender turn',
        text: 'Should not execute',
        requestId: 'req-revoked-sender',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_1',
          threadKey: 'oc_1',
          senderId: 'ou_revoked',
          chatType: 'dm',
        },
      },
    },
  });
  await consumerHandler((await port.claimNextJob!())!);
  assert.equal(runTurnCalls, 0);
  assert.equal((await port.getJob!(revokedSenderJob.id))?.status, 'failed');
  assert.equal((await port.getJob!(revokedSenderJob.id))?.error, 'channel_access_revoked');
  assert.equal(await port.getCallback!(`cb-${revokedSenderJob.id}`), null);

  // Mid-turn revocation: allowed sender starts, channel gets disabled while running -> aborts Pilot turn & drops callback
  const midTurnJob = await port.submit({
    idempotencyKey: 'req-mid-revoke',
    workspaceId: owner.workspaceId,
    channelId: liveChannel.id,
    originSenderId: 'ou_allowed_1',
    payload: {
      kind: 'run_turn',
      owner,
      input: {
        channelId: liveChannel.id,
        title: 'Mid-turn revoke',
        text: 'Start while allowed',
        requestId: 'req-mid-revoke',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_1',
          threadKey: 'oc_1',
          senderId: 'ou_allowed_1',
          chatType: 'dm',
        },
      },
    },
  });
  const claimedMid = (await port.claimNextJob!())!;
  const midPromise = consumerHandler(claimedMid);
  await new Promise((r) => setTimeout(r, 5));
  liveChannel = { ...liveChannel, enabled: false };
  await midPromise;
  assert.equal(runTurnCalls, 1);
  assert.deepEqual(abortedChats, ['pilot-mid-revoke']);
  assert.equal((await port.getJob!(midTurnJob.id))?.error, 'channel_access_revoked');
  assert.equal(await port.getCallback!(`cb-${midTurnJob.id}`), null);

  // 3. Worker deliverChannelCallback revalidates live channel + originSenderId and drops silently without sendMessage
  let fetchCalls = 0;
  const trackingFetch = (async () => {
    fetchCalls += 1;
    return Response.json({ code: 0 });
  }) as typeof fetch;

  // Case 3a: disabled channel
  await port.enqueueCallback!({
    deliveryId: 'cb-revoked-disabled',
    jobId: 'job-r1',
    channelId: liveChannel.id,
    originSenderId: 'ou_allowed_1',
    payload: { chatId: 'oc_1', text: 'Should never reach Feishu' },
  });
  const [claimedDisabled] = await port.claimPendingCallbacks!(5);
  assert.ok(claimedDisabled);
  const resDisabled = await deliverChannelCallback(claimedDisabled, {
    turnJobs: port,
    store: { getByIdPublic: async () => ({ ...liveChannel!, enabled: false }) },
    workerId: 'w-1',
    fetchImpl: trackingFetch,
  });
  assert.equal(resDisabled, 'failed');
  assert.equal(fetchCalls, 0);
  assert.equal((await port.getCallback!('cb-revoked-disabled'))?.status, 'failed');
  assert.equal((await port.getCallback!('cb-revoked-disabled'))?.error, 'channel_access_revoked');

  // Case 3b: enabled channel, but originSenderId removed from allowedSenders
  await port.enqueueCallback!({
    deliveryId: 'cb-revoked-sender',
    jobId: 'job-r2',
    channelId: liveChannel.id,
    originSenderId: 'ou_removed_user',
    payload: {
      chatId: 'oc_1',
      text: 'Should never reach removed user',
      contextMeta: { originSenderId: 'ou_removed_user' },
    },
  });
  const [claimedRemoved] = await port.claimPendingCallbacks!(5);
  assert.ok(claimedRemoved);
  const resRemoved = await deliverChannelCallback(claimedRemoved, {
    turnJobs: port,
    store: {
      getByIdPublic: async () =>
        makeTestChannel({
          enabled: true,
          config: normalizeChannelConfig('feishu', {
            accessPolicy: 'allowlist',
            allowedSenders: ['ou_allowed_1'],
          }),
        }),
    },
    workerId: 'w-1',
    fetchImpl: trackingFetch,
  });
  assert.equal(resRemoved, 'failed');
  assert.equal(fetchCalls, 0);
  assert.equal((await port.getCallback!('cb-revoked-sender'))?.status, 'failed');

  // Case 3c: end-to-end originSenderId propagation from runWithChannelInboundContext -> pa_start_async -> callback -> worker check
  const e2ePort = createInMemoryCloudTurnJobPort();
  const e2eBridge = createWorkerTurnJobBridge(e2ePort, { syncTimeoutMs: 1_000, asyncTimeoutMs: 2_000, asyncPollIntervalMs: 10 });
  let e2eChannel = makeTestChannel({
    id: 'ch-a12-e2e',
    enabled: true,
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_transient_user'],
    }),
  });
  await runWithChannelInboundContext(
    {
      platform: 'feishu',
      chatId: 'oc_e2e',
      threadKey: 'oc_e2e',
      senderId: 'ou_transient_user',
      chatType: 'dm',
      durableCallbackHandled: false,
    },
    () =>
      e2eBridge.sessions.startAsyncSession!(
        owner,
        { channelId: e2eChannel.id, title: 'Origin propagation', text: 'Make a card', requestId: 'req-a12-e2e-1' },
        async () => {},
      ),
  );
  const e2eClaimedJob = (await e2ePort.claimNextJob!())!;
  assert.equal(e2eClaimedJob.originSenderId, 'ou_transient_user');

  const e2eConsumer = createTurnJobConsumerHandler({
    turnJobs: e2ePort,
    routerDeps: {
      store: {
        getByIdPublic: async () => e2eChannel,
        upsertSession: async () => ({}) as never,
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: e2eBridge.runner,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => ({
        chatId: 'pilot-e2e-1',
        state: 'idle',
        assistantText: 'Confidential deliverable',
        artifacts: [],
        approvals: [],
      }),
      sendToSession: async () => { throw new Error('unused'); },
      stopSession: async () => {},
      answerSessionApproval: async () => { throw new Error('unused'); },
      renameSession: async () => true,
    },
  });
  await e2eConsumer(e2eClaimedJob);
  let e2eCallbacks = await e2ePort.claimPendingCallbacks!(5);
  for (let i = 0; i < 20 && e2eCallbacks.length === 0; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    e2eCallbacks = await e2ePort.claimPendingCallbacks!(5);
  }
  assert.equal(e2eCallbacks.length, 1);
  assert.equal(e2eCallbacks[0]!.originSenderId, 'ou_transient_user');

  // Revoke sender AFTER callback was enqueued but BEFORE worker delivers it -> dropped silently!
  e2eChannel = makeTestChannel({
    id: 'ch-a12-e2e',
    enabled: true,
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_other_owner'],
    }),
  });
  const e2eDelivery = await deliverChannelCallback(e2eCallbacks[0]!, {
    turnJobs: e2ePort,
    store: { getByIdPublic: async () => e2eChannel },
    workerId: 'w-e2e',
    fetchImpl: trackingFetch,
  });
  assert.equal(e2eDelivery, 'failed');
  assert.equal(fetchCalls, 0, 'Revoked sender callback must be dropped silently without calling platform adapter');
});

// =========================================================================
// A13: Atomic Redis submit + processing list + lease reaping recovery
// =========================================================================
test('A13: Redis submit is atomic via single Lua eval, claimNextJob tracks processing+leases, heartbeat renews lease, and expired leases recover up to maxJobAttempts', async () => {
  const fake = createFakeTurnJobRedis();
  const port = createRedisCloudTurnJobPort(fake.redis, {
    jobLeaseTtlMs: 250,
    maxJobAttempts: 2,
  });

  // 1. Atomic submit writes job hash, idempotency key, queue entry, and chatId map in ONE Lua eval
  const submitted = await port.submit({
    idempotencyKey: 'idem-a13-1',
    workspaceId: 'ws-a13',
    channelId: 'ch-a13',
    chatId: 'pilot-a13-1',
    originSenderId: 'ou_a13',
    payload: { kind: 'run_turn', emptyArr: [] },
  });
  const submitEvalCalls = fake.calls.filter((c) => c.cmd === 'eval' && String(c.args[0]).includes('JOB_SUBMIT_LUA'));
  assert.equal(submitEvalCalls.length, 1);
  assert.equal(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_QUEUE_KEY)?.length, 1);
  assert.equal(fake.strings.get(`${TURN_JOB_REDIS_KEYS.JOB_IDEM_PREFIX}idem-a13-1`)?.value, submitted.id);
  assert.equal(fake.strings.get(`${TURN_JOB_REDIS_KEYS.JOB_CHAT_PREFIX}pilot-a13-1`)?.value, submitted.id);

  // Duplicate idempotencyKey returns existing job without pushing duplicate queue entry
  const duplicate = await port.submit({
    idempotencyKey: 'idem-a13-1',
    workspaceId: 'ws-a13',
    channelId: 'ch-a13',
    payload: { kind: 'run_turn', ignored: true },
  });
  assert.equal(duplicate.id, submitted.id);
  assert.equal(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_QUEUE_KEY)?.length, 1);
  // Empty arrays inside payload are preserved intact (zero Lua cjson corruption)
  assert.deepEqual((duplicate.payload as { emptyArr: unknown[] }).emptyArr, []);

  // 2. Claim moves job into processing + leases ZSET
  const claimed1 = await port.claimNextJob!();
  assert.ok(claimed1);
  assert.equal(claimed1.id, submitted.id);
  assert.equal(claimed1.status, 'running');
  assert.equal(claimed1.attempts, 1);
  assert.deepEqual(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_QUEUE_KEY), []);
  assert.deepEqual(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_PROCESSING_KEY), [submitted.id]);
  const initialLeaseScore = fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.get(submitted.id);
  assert.ok(initialLeaseScore && initialLeaseScore > Date.now());

  // 3. Heartbeat extends the lease score in og:turnjob:leases
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await port.heartbeat(submitted.id), true);
  const renewedLeaseScore = fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.get(submitted.id);
  assert.ok(renewedLeaseScore && renewedLeaseScore > initialLeaseScore);

  // 4. Simulate replica crash -> lease expires -> next claimNextJob reaps & re-claims (attempt 2)
  fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)!.set(submitted.id, Date.now() - 10);
  const claimed2 = await port.claimNextJob!();
  assert.ok(claimed2, 'Expired lease must be reaped and re-claimed by surviving replica');
  assert.equal(claimed2.id, submitted.id);
  assert.equal(claimed2.attempts, 2);
  assert.equal(claimed2.status, 'running');

  // 5. Simulate 2nd crash hitting maxJobAttempts=2 -> reaped as terminal failed (no infinite retry)
  fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)!.set(submitted.id, Date.now() - 10);
  const claimed3 = await port.claimNextJob!();
  assert.equal(claimed3, null);
  const terminal = await port.getJob!(submitted.id);
  assert.equal(terminal?.status, 'failed');
  assert.match(terminal?.error ?? '', /lease expired/i);
  assert.deepEqual(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_PROCESSING_KEY), []);
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.size ?? 0, 0);

  // 6. completeJob removes job from processing & leases cleanly
  const okJob = await port.submit({
    idempotencyKey: 'idem-a13-complete',
    workspaceId: 'ws-a13',
    channelId: 'ch-a13',
    payload: { kind: 'get_chat' },
  });
  assert.ok(await port.claimNextJob!());
  await port.completeJob!(okJob.id, { ok: true });
  assert.deepEqual(fake.lists.get(TURN_JOB_REDIS_KEYS.JOB_PROCESSING_KEY), []);
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.has(okJob.id) ?? false, false);

  // 7. In-memory port matches exact lease recovery semantics
  const memPort = createInMemoryCloudTurnJobPort({ jobLeaseTtlMs: 30, maxJobAttempts: 2 });
  const memJob = await memPort.submit({
    idempotencyKey: 'idem-mem-lease',
    workspaceId: 'ws-1',
    channelId: 'ch-1',
    payload: { kind: 'run_turn' },
  });
  const m1 = await memPort.claimNextJob!();
  assert.equal(m1?.attempts, 1);
  await new Promise((r) => setTimeout(r, 45));
  const m2 = await memPort.claimNextJob!();
  assert.equal(m2?.id, memJob.id);
  assert.equal(m2?.attempts, 2);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(await memPort.claimNextJob!(), null);
  assert.equal((await memPort.getJob!(memJob.id))?.status, 'failed');
});

// =========================================================================
// A14 + A15: Per-item TTL keys + due ZSET (no HGETALL) + atomic Lua leaseToken fencing
// =========================================================================
test('A14+A15: Redis callbacks use per-item keys + due ZSET without shared HGETALL, enforce leaseToken CAS fencing, and compact delivered/failed receipts with 24h TTL', async () => {
  const fake = createFakeTurnJobRedis();
  const port = createRedisCloudTurnJobPort(fake.redis, { claimLockTtlMs: 250 });

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);
  await port.enqueueCallback!({
    deliveryId: 'cb-fence-1',
    jobId: 'job-fence-1',
    channelId: 'ch-fence-1',
    originSenderId: 'ou_fence',
    payload: {
      chatId: 'oc_fence',
      text: 'Hello with PNG',
      media: [{ kind: 'image', filename: 'img.png', mimeType: 'image/png', bytes: pngBytes }],
    },
  });

  // Stored under per-item key + due ZSET (never legacy shared og:turnjob:callbacks hash)
  const itemKey = `${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-fence-1`;
  assert.ok(fake.hashes.has(itemKey));
  assert.equal(fake.hashes.has('og:turnjob:callbacks'), false);
  assert.ok(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-fence-1'));

  // Replica 1 claims -> gets unique leaseToken1; immediate second claim returns empty (atomic exclusion)
  const [claim1] = await port.claimPendingCallbacks!(10);
  assert.ok(claim1);
  assert.equal(claim1.attempts, 1);
  assert.ok(claim1.leaseToken);
  assert.equal(claim1.originSenderId, 'ou_fence');
  const media1 = (claim1.payload as { media: Array<{ bytes: Uint8Array }> }).media[0]!;
  assert.deepEqual(Buffer.from(media1.bytes), pngBytes);
  assert.deepEqual(await port.claimPendingCallbacks!(10), []);

  // Verify claimPendingCallbacks used ZRANGEBYSCORE and NEVER HGETALL on shared hash
  assert.ok(fake.calls.some((c) => c.cmd === 'zrangebyscore' && c.args[0] === TURN_JOB_REDIS_KEYS.CB_DUE_KEY));
  assert.equal(fake.calls.some((c) => c.cmd === 'hgetall' && c.args[0] === 'og:turnjob:callbacks'), false);

  // Simulate Replica 1 stalling past lease TTL -> Replica 2 reclaims with leaseToken2
  fake.hashes.get(itemKey)!.fields.set('leaseExpiresAtMs', String(Date.now() - 10));
  fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)!.set('cb-fence-1', Date.now() - 10);

  const [claim2] = await port.claimPendingCallbacks!(10);
  assert.ok(claim2);
  assert.equal(claim2.attempts, 2);
  assert.ok(claim2.leaseToken && claim2.leaseToken !== claim1.leaseToken);

  // Stale Replica 1 attempts retry / fail / delivered with old token1 -> ALL rejected by Lua CAS!
  assert.equal(await port.scheduleCallbackRetry!('cb-fence-1', 'stale timeout', { maxAttempts: 5 }, claim1.leaseToken), null);
  assert.equal(await port.markCallbackFailed!('cb-fence-1', 'stale fail', claim1.leaseToken), null);
  assert.equal(await port.markCallbackDelivered!('cb-fence-1', claim1.leaseToken), null);
  assert.equal((await port.getCallback!('cb-fence-1'))?.status, 'delivering');
  assert.equal((await port.getCallback!('cb-fence-1'))?.leaseToken, claim2.leaseToken);

  // Active Replica 2 delivers with valid token2 -> succeeds, strips media payload, sets EX 86400, removes from due ZSET
  const delivered = await port.markCallbackDelivered!('cb-fence-1', claim2.leaseToken);
  assert.ok(delivered);
  assert.equal(delivered.status, 'delivered');
  assert.equal(delivered.payload, undefined, 'Delivered receipt must strip raw payload/media bytes');
  assert.equal(fake.hashes.get(itemKey)?.fields.has('payload'), false);
  assert.equal(fake.hashes.get(itemKey)?.lastTtlSec, CALLBACK_RECEIPT_TTL_SEC);
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-fence-1'), false);

  // Stale Replica 1 cannot resurrect a delivered callback via retry or fail!
  assert.equal(await port.scheduleCallbackRetry!('cb-fence-1', 'late error', { maxAttempts: 5 }, claim1.leaseToken), null);
  assert.equal(await port.scheduleCallbackRetry!('cb-fence-1', 'late error without token', { maxAttempts: 5 }), null);
  assert.equal(await port.markCallbackFailed!('cb-fence-1', 'late fail'), null);
  assert.equal((await port.getCallback!('cb-fence-1'))?.status, 'delivered');

  // Idempotent re-enqueue within 24h returns delivered receipt without re-adding to due ZSET
  const reEnqueued = await port.enqueueCallback!({
    deliveryId: 'cb-fence-1',
    jobId: 'job-fence-1',
    channelId: 'ch-fence-1',
    payload: { text: 'duplicate should be ignored' },
  });
  assert.equal(reEnqueued.status, 'delivered');
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-fence-1'), false);

  // End-to-end: deliverChannelCallback passes leaseToken so a stale failing worker cannot overwrite a newer delivery
  await port.enqueueCallback!({
    deliveryId: 'cb-e2e-fence',
    jobId: 'job-e2e-fence',
    channelId: 'ch-fence-1',
    payload: { deliveryUrl: 'https://cb.example.test/hook', text: 'race test' },
  });
  const [slowClaim] = await port.claimPendingCallbacks!(5);
  assert.ok(slowClaim?.leaseToken);
  fake.hashes.get(`${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-e2e-fence`)!.fields.set('leaseExpiresAtMs', String(Date.now() - 10));
  fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)!.set('cb-e2e-fence', Date.now() - 10);
  const [fastClaim] = await port.claimPendingCallbacks!(5);
  assert.ok(fastClaim?.leaseToken && fastClaim.leaseToken !== slowClaim.leaseToken);

  const fastOutcome = await deliverChannelCallback(fastClaim, {
    turnJobs: port,
    store: { getByIdPublic: async () => null },
    workerId: 'worker-fast',
    fetchImpl: (async () => new Response('ok', { status: 200 })) as typeof fetch,
  });
  assert.equal(fastOutcome, 'delivered');

  // Slow replica now finishes with HTTP 503 -> scheduleCallbackRetry is fenced off, callback remains delivered!
  const slowOutcome = await deliverChannelCallback(slowClaim, {
    turnJobs: port,
    store: { getByIdPublic: async () => null },
    workerId: 'worker-slow',
    fetchImpl: (async () => new Response('timeout', { status: 503 })) as typeof fetch,
  });
  assert.equal(slowOutcome, 'failed');
  assert.equal((await port.getCallback!('cb-e2e-fence'))?.status, 'delivered');
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-e2e-fence'), false);

  // Terminal failure also compacts payload & sets EX 86400
  await port.enqueueCallback!({
    deliveryId: 'cb-compact-fail',
    jobId: 'job-cf',
    channelId: 'ch-fence-1',
    payload: { text: 'big media', media: [{ kind: 'image', filename: 'x.png', mimeType: 'image/png', bytes: pngBytes }] },
  });
  const [failClaim] = await port.claimPendingCallbacks!(5);
  const failedRec = await port.markCallbackFailed!('cb-compact-fail', 'permanent 400', failClaim!.leaseToken);
  assert.equal(failedRec?.status, 'failed');
  assert.equal(failedRec?.payload, undefined);
  assert.equal(fake.hashes.get(`${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-compact-fail`)?.fields.has('payload'), false);
  assert.equal(fake.hashes.get(`${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-compact-fail`)?.lastTtlSec, CALLBACK_RECEIPT_TTL_SEC);
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-compact-fail'), false);

  // Parity check on in-memory port fencing
  const memPort = createInMemoryCloudTurnJobPort({ claimLockTtlMs: 25 });
  await memPort.enqueueCallback!({
    deliveryId: 'mem-cb-1',
    jobId: 'mem-job-1',
    channelId: 'ch-1',
    payload: { text: 'hello' },
  });
  const [mc1] = await memPort.claimPendingCallbacks!(5);
  await new Promise((r) => setTimeout(r, 35));
  const [mc2] = await memPort.claimPendingCallbacks!(5);
  assert.ok(mc1?.leaseToken && mc2?.leaseToken && mc1.leaseToken !== mc2.leaseToken);
  assert.equal(await memPort.scheduleCallbackRetry!('mem-cb-1', 'stale', { maxAttempts: 5 }, mc1.leaseToken), null);
  assert.equal((await memPort.markCallbackDelivered!('mem-cb-1', mc2.leaseToken))?.status, 'delivered');
  assert.equal((await memPort.getCallback!('mem-cb-1'))?.payload, undefined);
});

// =========================================================================
// B6: decidePairing rejects already-decided and expired pairings
// =========================================================================
test('B6: service.decidePairing rejects rejected, approved, used, and expired pairings without mutating allowedSenders', async () => {
  let channel = makeTestChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'pairing',
      allowedSenders: [],
    }),
  });
  const owner: ChannelOwner = { workspaceId: channel.workspaceId, ownerId: channel.ownerId };
  const pairings = new Map<string, ChannelPairingRecord>();
  const now = Date.now();
  const basePairing = (id: string, status: ChannelPairingRecord['status'], expiresOffsetMs: number): ChannelPairingRecord => ({
    id,
    channelId: channel.id,
    kind: 'pairing_request',
    code: `CODE${id}`,
    externalSenderId: `ou_${id}`,
    externalSenderName: `User ${id}`,
    role: 'owner',
    status,
    expiresAt: new Date(now + expiresOffsetMs).toISOString(),
    createdAt: new Date(now - 60_000).toISOString(),
    updatedAt: new Date(now - 60_000).toISOString(),
  });

  pairings.set('p-rejected', basePairing('p-rejected', 'rejected', 3600_000));
  pairings.set('p-approved', basePairing('p-approved', 'approved', 3600_000));
  pairings.set('p-used', basePairing('p-used', 'used', 3600_000));
  pairings.set('p-expired-status', basePairing('p-expired-status', 'expired', -1_000));
  pairings.set('p-expired-time', basePairing('p-expired-time', 'pending', -5_000));
  pairings.set('p-valid', basePairing('p-valid', 'pending', 3600_000));

  let storeUpdates = 0;
  const service = createChannelService({
    store: {
      getByOwner: async () => channel,
      findPairingById: async (_chId: string, pairingId: string) => pairings.get(pairingId) ?? null,
      updatePairingStatus: async (_chId: string, pairingId: string, status: ChannelPairingRecord['status']) => {
        const rec = pairings.get(pairingId);
        if (!rec) return null;
        if ((status === 'approved' || status === 'rejected' || status === 'used') && (rec.status !== 'pending' || Date.parse(rec.expiresAt) <= Date.now())) {
          return null;
        }
        if (status === 'expired' && rec.status !== 'pending') {
          return null;
        }
        const updated = { ...rec, status };
        pairings.set(pairingId, updated);
        return updated;
      },
      update: async (_o: ChannelOwner, _id: string, patch: Partial<DecryptedChannel>) => {
        storeUpdates += 1;
        channel = { ...channel, ...patch, config: patch.config ?? channel.config };
        return channel;
      },
      listPairings: async () => [...pairings.values()],
    } as never,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });

  for (const nonPendingId of ['p-rejected', 'p-approved', 'p-used', 'p-expired-status']) {
    await assert.rejects(
      () => service.decidePairing(owner, channel.id, nonPendingId, true),
      (err: unknown) => isCloudError(err) && err.status === 409 && err.details?.errorCode === 'PAIRING_ALREADY_DECIDED',
      `Non-pending pairing ${nonPendingId} must be rejected with 409`,
    );
  }

  await assert.rejects(
    () => service.decidePairing(owner, channel.id, 'p-expired-time', true),
    (err: unknown) => isCloudError(err) && err.code === 'PAIRING_EXPIRED' && err.status === 410,
    'Expired pending pairing must be rejected with PAIRING_EXPIRED',
  );
  assert.equal(pairings.get('p-expired-time')?.status, 'expired');
  assert.equal(storeUpdates, 0);
  assert.deepEqual(channel.config.allowedSenders, []);

  // Valid pending pairing succeeds once, and a second attempt is rejected as 409
  const approved = await service.decidePairing(owner, channel.id, 'p-valid', true);
  assert.equal(approved.pairing.status, 'approved');
  assert.deepEqual(approved.channel.config.allowedSenders, ['ou_p-valid']);
  await assert.rejects(
    () => service.decidePairing(owner, channel.id, 'p-valid', true),
    (err: unknown) => isCloudError(err) && err.status === 409,
  );
});

// =========================================================================
// P0 #1: Keep job lease alive via interval heartbeats during blocking Pilot calls
// =========================================================================
test('P0 #1: run_turn and blocking approval/session jobs renew job leases while Pilot calls are in flight and stop after completion', async () => {
  const basePort = createInMemoryCloudTurnJobPort({ jobLeaseTtlMs: 60_000 });
  const heartbeatTimestamps = new Map<string, number[]>();
  const port: typeof basePort = {
    ...basePort,
    async heartbeat(id: string) {
      const list = heartbeatTimestamps.get(id) ?? [];
      list.push(Date.now());
      heartbeatTimestamps.set(id, list);
      return basePort.heartbeat(id);
    },
  };

  let runTurnResolvedAt = 0;
  let approvalResolvedAt = 0;
  let paCreateResolvedAt = 0;
  let paSendResolvedAt = 0;
  let paApproveResolvedAt = 0;

  const handler = createTurnJobConsumerHandler({
    turnJobs: port,
    heartbeatIntervalMs: 20,
    routerDeps: {
      store: { upsertSession: async () => ({}) as never } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as never,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async () => {
        await new Promise((r) => setTimeout(r, 75));
        runTurnResolvedAt = Date.now();
        return { chatId: 'chat-hb-direct', state: 'idle', assistantText: 'Done', artifacts: [], approvals: [] };
      },
      stopTurn: async () => {},
      answerApproval: async () => {
        await new Promise((r) => setTimeout(r, 65));
        approvalResolvedAt = Date.now();
        return { chatId: 'chat-hb-appr', state: 'idle', assistantText: 'Approved', artifacts: [], approvals: [] };
      },
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => {
        await new Promise((r) => setTimeout(r, 65));
        paCreateResolvedAt = Date.now();
        return { chatId: 'chat-hb-pa-create', state: 'idle', assistantText: 'Created', artifacts: [], approvals: [] };
      },
      sendToSession: async () => {
        await new Promise((r) => setTimeout(r, 65));
        paSendResolvedAt = Date.now();
        return { chatId: 'chat-hb-pa-send', state: 'idle', assistantText: 'Sent', artifacts: [], approvals: [] };
      },
      stopSession: async () => {},
      answerSessionApproval: async () => {
        await new Promise((r) => setTimeout(r, 65));
        paApproveResolvedAt = Date.now();
        return { chatId: 'chat-hb-pa-appr', state: 'idle', assistantText: 'PA Approved', artifacts: [], approvals: [] };
      },
      renameSession: async () => true,
    },
  });

  const owner: ChannelOwner = { workspaceId: 'ws-hb', ownerId: 'owner-hb' };

  // 1. Slow blocking runner.runTurn must receive multiple heartbeats BEFORE resolving
  const directJob = await port.submit({
    idempotencyKey: 'hb-direct-1',
    workspaceId: owner.workspaceId,
    channelId: 'ch-hb',
    payload: {
      kind: 'run_turn',
      owner,
      input: {
        channelId: 'ch-hb',
        title: 'Slow direct turn',
        text: 'Build a game',
        requestId: 'hb-direct-1',
      },
    },
  });
  await handler((await port.claimNextJob!())!);
  const directHbsBeforeResolve = (heartbeatTimestamps.get(directJob.id) ?? []).filter((ts) => ts <= runTurnResolvedAt);
  assert.ok(
    directHbsBeforeResolve.length >= 2,
    `Expected >= 2 heartbeats before runner.runTurn resolved, got ${directHbsBeforeResolve.length}`,
  );
  const directCountAtEnd = (heartbeatTimestamps.get(directJob.id) ?? []).length;
  await new Promise((r) => setTimeout(r, 55));
  assert.equal(
    (heartbeatTimestamps.get(directJob.id) ?? []).length,
    directCountAtEnd,
    'Heartbeat interval must be cleared once run_turn completes',
  );

  // 2. Blocking answer_approval, pa_create_and_run, pa_send_to_session, and pa_answer_approval also keep leases alive
  const blockingJobs: Array<{ key: string; payload: unknown; resolvedAt: () => number }> = [
    {
      key: 'hb-answer-approval',
      payload: { kind: 'answer_approval', owner, chatId: 'chat-hb-appr', approvalId: 'a1', approved: true },
      resolvedAt: () => approvalResolvedAt,
    },
    {
      key: 'hb-pa-create',
      payload: { kind: 'pa_create_and_run', owner, input: { title: 't', text: 'x', requestId: 'r1' } },
      resolvedAt: () => paCreateResolvedAt,
    },
    {
      key: 'hb-pa-send',
      payload: { kind: 'pa_send_to_session', owner, input: { chatId: 'c1', text: 'x', requestId: 'r2' } },
      resolvedAt: () => paSendResolvedAt,
    },
    {
      key: 'hb-pa-appr',
      payload: { kind: 'pa_answer_approval', owner, chatId: 'c1', approvalId: 'a2', accepted: true },
      resolvedAt: () => paApproveResolvedAt,
    },
  ];

  for (const spec of blockingJobs) {
    const submitted = await port.submit({
      idempotencyKey: spec.key,
      workspaceId: owner.workspaceId,
      channelId: 'odi',
      payload: spec.payload,
    });
    await handler((await port.claimNextJob!())!);
    const hits = (heartbeatTimestamps.get(submitted.id) ?? []).filter((ts) => ts <= spec.resolvedAt());
    assert.ok(hits.length >= 2, `Expected >= 2 heartbeats during ${spec.key}, got ${hits.length}`);
  }
});

// =========================================================================
// P0 #2: pa_start_async awaited inline + isClosing wired through channels-odi-wiring
// =========================================================================
test('P0 #2: pa_start_async is awaited inline inside consumer activeJobs so stop() waits for graceful requeue on shutdown', async () => {
  const basePort = createInMemoryCloudTurnJobPort();
  let requeueFinished = false;
  let requeueStarted = false;
  const port: typeof basePort = {
    ...basePort,
    async requeueJob(id, opts) {
      requeueStarted = true;
      await new Promise((r) => setTimeout(r, 40));
      const res = await basePort.requeueJob!(id, opts);
      requeueFinished = true;
      return res;
    },
  };

  let closing = false;
  let enteredWait = false;
  const job = await port.submit({
    idempotencyKey: 'pa:async:p0-2-inline',
    workspaceId: 'ws-p0-2',
    channelId: 'ch-p0-2',
    payload: {
      kind: 'pa_start_async',
      owner: { workspaceId: 'ws-p0-2', ownerId: 'owner-p0-2' },
      input: {
        title: 'Long async Odi',
        text: 'Build a level',
        requestId: 'p0-2-inline',
        channelId: 'ch-p0-2',
      },
    },
  });

  const consumer = port.startConsumer!(
    createTurnJobConsumerHandler({
      turnJobs: port,
      isClosing: () => closing,
      asyncPollIntervalMs: 10,
      routerDeps: {
        store: { upsertSession: async () => ({}) as never } as never,
        coordinator: createLocalChannelCoordinator(),
        runner: {} as never,
        publicOrigin: 'https://cloud.example.test',
      },
      runner: {
        runTurn: async () => { throw new Error('unused'); },
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async (_o, chatId) => {
          enteredWait = true;
          return { chatId, state: 'running', assistantText: '', artifacts: [], approvals: [] };
        },
      },
      sessions: {
        listSessions: async () => [],
        inspectSession: async () => null,
        searchSessions: async () => [],
        createAndRunSession: async () => ({
          chatId: 'pilot-inline-1',
          state: 'running',
          assistantText: '',
          artifacts: [],
          approvals: [],
        }),
        sendToSession: async () => { throw new Error('unused'); },
        stopSession: async () => {},
        answerSessionApproval: async () => { throw new Error('unused'); },
        renameSession: async () => true,
      },
    }),
    { pollIntervalMs: 10, concurrency: 1 },
  );

  for (let i = 0; i < 40 && !enteredWait; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(enteredWait, true, 'Expected pa_start_async to enter waitForTerminalTurn');

  // Trigger shutdown: consumer.stop() MUST wait until requeueJob finishes before resolving!
  closing = true;
  await consumer.stop();
  assert.equal(requeueStarted, true);
  assert.equal(requeueFinished, true, 'consumer.stop() must await inline pa_start_async requeueJob before resolving');
  const requeued = await basePort.getJob!(job.id);
  assert.equal(requeued?.status, 'queued');
  assert.equal((requeued?.payload as { resumeChatId?: string } | undefined)?.resumeChatId, 'pilot-inline-1');

  // Also verify createChannelsAndOdiWiring wires isShuttingDown and close() into turnJobConsumer
  const wiringPort = createInMemoryCloudTurnJobPort();
  let shuttingDown = false;
  let wiringEnteredPoll = false;
  const wiring = createChannelsAndOdiWiring({
    deps: {
      channelTurnJobPort: wiringPort,
      channelTurnJobPollMs: 10,
      channelStore: {
        upsertSession: async () => ({}) as never,
        getByIdPublic: async () => null,
      } as never,
      channelCoordinator: createLocalChannelCoordinator(),
      channelRunner: {
        runTurn: async () => ({ chatId: 'pilot-wiring-1', state: 'running', assistantText: '', artifacts: [], approvals: [] }),
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async (_o, chatId) => {
          wiringEnteredPoll = true;
          return { chatId, state: 'running', assistantText: '', artifacts: [], approvals: [] };
        },
      },
      personalAgentStore: {} as never,
      personalAgentBrain: {} as never,
    },
    config: {
      AUTH_MODE: 'dev',
      ALLOW_INSECURE_DEV_AUTH: true,
      NODE_ENV: 'test',
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:' + 'k'.repeat(32),
    },
    db: {} as never,
    eventBus: {},
    defaultFetch: fetch,
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    authStore: { findMembership: async () => ({ role: 'owner' } as never) },
    assets: { openAssetVersionFile: async () => { throw new Error('unused'); } },
    publishApprovals: {} as never,
    appOrigin: 'https://cloud.example.test',
    isShuttingDown: () => shuttingDown,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const wiringJob = await wiringPort.submit({
    idempotencyKey: 'wiring-shutdown-job',
    workspaceId: 'ws-wiring',
    channelId: 'odi',
    payload: {
      kind: 'run_turn',
      owner: { workspaceId: 'ws-wiring', ownerId: 'owner-wiring' },
      input: { channelId: 'odi', title: 'Wiring', text: 'Work', requestId: 'wiring-shutdown-job' },
    },
  });
  for (let i = 0; i < 40 && !wiringEnteredPoll; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(wiringEnteredPoll, true);
  shuttingDown = true;
  await wiring.close();
  const afterWiringClose = await wiringPort.getJob!(wiringJob.id);
  assert.equal(afterWiringClose?.status, 'queued', 'channels-odi-wiring close() must trigger isClosing and requeue active turn');
  assert.equal((afterWiringClose?.payload as { resumeChatId?: string } | undefined)?.resumeChatId, 'pilot-wiring-1');
});

// =========================================================================
// P1 #4: Cap attempts >= maxAttempts on stale delivering callback reclaims
// =========================================================================
test('P1 #4: CB_CLAIM_LUA and in-memory port fail exhausted stale delivering callbacks at maxAttempts instead of looping forever', async () => {
  // 1. Redis port (CB_CLAIM_LUA)
  const fake = createFakeTurnJobRedis();
  const redisPort = createRedisCloudTurnJobPort(fake.redis, { claimLockTtlMs: 250, maxCallbackAttempts: 2 });
  await redisPort.enqueueCallback!({
    deliveryId: 'cb-poison-redis',
    jobId: 'job-poison-1',
    channelId: 'ch-poison-1',
    payload: { text: 'poison media payload' },
  });

  const itemKey = `${TURN_JOB_REDIS_KEYS.CB_ITEM_PREFIX}cb-poison-redis`;
  // Attempt 1 -> worker crashes before finalizing
  const [c1] = await redisPort.claimPendingCallbacks!(5);
  assert.equal(c1?.attempts, 1);
  fake.hashes.get(itemKey)!.fields.set('leaseExpiresAtMs', String(Date.now() - 10));
  fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)!.set('cb-poison-redis', Date.now() - 10);

  // Attempt 2 (reaches maxAttempts=2) -> worker crashes again
  const [c2] = await redisPort.claimPendingCallbacks!(5);
  assert.equal(c2?.attempts, 2);
  fake.hashes.get(itemKey)!.fields.set('leaseExpiresAtMs', String(Date.now() - 10));
  fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)!.set('cb-poison-redis', Date.now() - 10);

  // Next claim must transition to terminal failed, strip payload/lease fields, EXPIRE 86400, ZREM, and return []
  const c3 = await redisPort.claimPendingCallbacks!(5);
  assert.deepEqual(c3, []);
  const failedRedis = await redisPort.getCallback!('cb-poison-redis');
  assert.equal(failedRedis?.status, 'failed');
  assert.equal(failedRedis?.error, 'callback_lease_attempts_exhausted');
  assert.equal(failedRedis?.payload, undefined);
  assert.equal(failedRedis?.leaseToken, undefined);
  assert.equal(failedRedis?.leaseExpiresAt, undefined);
  assert.equal(failedRedis?.nextAttemptAt, undefined);
  assert.equal(fake.hashes.get(itemKey)?.fields.has('payload'), false);
  assert.equal(fake.hashes.get(itemKey)?.lastTtlSec, CALLBACK_RECEIPT_TTL_SEC);
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.CB_DUE_KEY)?.has('cb-poison-redis'), false);

  // 2. In-memory port parity
  const memPort = createInMemoryCloudTurnJobPort({ claimLockTtlMs: 20, maxCallbackAttempts: 2 });
  await memPort.enqueueCallback!({
    deliveryId: 'cb-poison-mem',
    jobId: 'job-poison-2',
    channelId: 'ch-poison-2',
    payload: { text: 'poison mem payload' },
  });
  const [m1] = await memPort.claimPendingCallbacks!(5);
  assert.equal(m1?.attempts, 1);
  await new Promise((r) => setTimeout(r, 30));
  const [m2] = await memPort.claimPendingCallbacks!(5);
  assert.equal(m2?.attempts, 2);
  await new Promise((r) => setTimeout(r, 30));
  const m3 = await memPort.claimPendingCallbacks!(5);
  assert.deepEqual(m3, []);
  const failedMem = await memPort.getCallback!('cb-poison-mem');
  assert.equal(failedMem?.status, 'failed');
  assert.equal(failedMem?.error, 'callback_lease_attempts_exhausted');
  assert.equal(failedMem?.payload, undefined);
  assert.equal(failedMem?.leaseToken, undefined);
  assert.equal(failedMem?.leaseExpiresAt, undefined);
});

// =========================================================================
// P1 #5: tightenedFromOpen wildcard revoke + gateway-manager lease race guard
// =========================================================================
test('P1 #5: service.update emits wildcard revoke on tightenedFromOpen even with removedSenders, and gateway-manager protects leases across principal revoke & reload races', async () => {
  // 1. service.update: tightenedFromOpen + removedSenders -> wildcard revoke (no principal) + reload
  const syncCoordinator = createLocalChannelCoordinator();
  const syncEvents: ChannelSyncMessage[] = [];
  await syncCoordinator.subscribeSync((msg) => syncEvents.push(msg));

  let openChannel = makeTestChannel({
    id: 'ch-open-tighten',
    enabled: true,
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'open',
      allowedSenders: ['ou_old_1', 'ou_keep_1'],
    }),
  });
  const owner: ChannelOwner = { workspaceId: openChannel.workspaceId, ownerId: openChannel.ownerId };
  const service = createChannelService({
    store: {
      getByOwner: async () => openChannel,
      update: async (_o: ChannelOwner, _id: string, patch: Partial<DecryptedChannel>) => {
        openChannel = { ...openChannel, ...patch, config: patch.config ?? openChannel.config };
        return openChannel;
      },
      listPairings: async () => [],
    } as never,
    coordinator: syncCoordinator,
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });

  await service.update(owner, openChannel.id, {
    config: { accessPolicy: 'allowlist', allowedSenders: ['ou_keep_1'] },
  });
  assert.deepEqual(syncEvents, [
    { channelId: openChannel.id, action: 'revoke', workspaceId: owner.workspaceId },
    { channelId: openChannel.id, action: 'reload', workspaceId: owner.workspaceId },
  ]);

  // 2. gateway-manager: principal-scoped revoke does NOT stop transport; late wildcard stopEntry does NOT release newer reload lease
  const gmChannel = makeTestChannel({ id: 'ch-gm-race', enabled: true });
  const listeners: Array<(msg: ChannelSyncMessage) => void> = [];
  let leaseHeld = false;
  let leaseAcquireCount = 0;
  let leaseReleaseCount = 0;
  const gmCoordinator: ChannelCoordinatorPort = {
    instanceId: 'worker-gm-race',
    async acquireLease() {
      if (leaseHeld) return false;
      leaseHeld = true;
      leaseAcquireCount += 1;
      return true;
    },
    async renewLease() {
      return leaseHeld;
    },
    async releaseLease() {
      leaseHeld = false;
      leaseReleaseCount += 1;
    },
    async claimEventDedup() {
      return true;
    },
    async publishSync(msg) {
      for (const fn of listeners) fn(msg);
    },
    async subscribeSync(handler) {
      listeners.push(handler);
      return async () => {};
    },
  };

  const adapter = getChannelAdapter('feishu');
  const origStart = adapter.startTransport;
  const firstStopGate: { release?: () => void } = {};
  let transportStarts = 0;
  let transportStops = 0;
  const abortCalls: Array<{ channelId: string; principal?: string }> = [];

  adapter.startTransport = async (): Promise<ActiveChannelTransport> => {
    transportStarts += 1;
    const idx = transportStarts;
    return {
      stop: async () => {
        transportStops += 1;
        if (idx === 1) {
          await new Promise<void>((resolve) => {
            firstStopGate.release = resolve;
          });
        }
      },
    };
  };

  const gm = createChannelGatewayManager({
    store: {
      listEnabledPersistent: async () => [gmChannel],
      getByIdPublic: async () => gmChannel,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: gmCoordinator,
    router: {
      handleInbound: async () => ({ handled: true, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: (channelId, filter) => {
        abortCalls.push({ channelId, principal: filter?.principal });
        return 1;
      },
    },
    reconcileIntervalMs: 60_000,
  });

  try {
    await gm.start();
    assert.equal(gm.activeCount(), 1);
    assert.equal(leaseHeld, true);
    assert.equal(transportStarts, 1);

    // 2a. Principal-scoped revoke aborts only that principal's turns and leaves transport + lease untouched
    await gmCoordinator.publishSync({
      channelId: gmChannel.id,
      action: 'revoke',
      workspaceId: gmChannel.workspaceId,
      principal: 'ou_removed',
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(abortCalls, [{ channelId: gmChannel.id, principal: 'ou_removed' }]);
    assert.equal(transportStops, 0, 'Principal-scoped revoke must NOT stop the channel transport');
    assert.equal(gm.activeCount(), 1);
    assert.equal(leaseHeld, true);

    // 2b. Channel-wide wildcard revoke (slow transport.stop()) followed immediately by reload ->
    //     reload acquires a fresh lease; when slow transport #1 finishes stopping, it MUST NOT drop reload's lease!
    await gmCoordinator.publishSync({
      channelId: gmChannel.id,
      action: 'revoke',
      workspaceId: gmChannel.workspaceId,
    });
    await gmCoordinator.publishSync({
      channelId: gmChannel.id,
      action: 'reload',
      workspaceId: gmChannel.workspaceId,
    });

    for (let i = 0; i < 40 && transportStarts < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(transportStarts, 2, 'Reload should have started transport #2');
    assert.equal(gm.activeCount(), 1);
    assert.equal(leaseHeld, true);
    const releasesBeforeLateStop = leaseReleaseCount;

    // Now let transport #1's slow stop() finish
    assert.ok(firstStopGate.release, 'Transport #1 stop should have been invoked');
    firstStopGate.release();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(leaseHeld, true, 'Late stopEntry must NOT release a lease owned by a newer reload generation');
    assert.equal(leaseReleaseCount, releasesBeforeLateStop, 'Late stopEntry must not call releaseLease');
    assert.equal(leaseAcquireCount, 2);
  } finally {
    firstStopGate.release?.();
    await gm.close();
    adapter.startTransport = origStart;
  }
});

// =========================================================================
// P1 #6: Atomic decidePairing transition prevents concurrent double-decision
// =========================================================================
test('P1 #6: concurrent decidePairing calls are serialized atomically without overwriting status or double-mutating allowedSenders', async () => {
  let channel = makeTestChannel({
    id: 'ch-pair-race',
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'pairing',
      allowedSenders: [],
    }),
  });
  const owner: ChannelOwner = { workspaceId: channel.workspaceId, ownerId: channel.ownerId };
  const now = Date.now();
  const pairings = new Map<string, ChannelPairingRecord>([
    [
      'p-race-1',
      {
        id: 'p-race-1',
        channelId: channel.id,
        kind: 'pairing_request',
        code: 'RACE0001',
        externalSenderId: 'ou_race_1',
        externalSenderName: 'Race User 1',
        role: 'owner',
        status: 'pending',
        expiresAt: new Date(now + 3600_000).toISOString(),
        createdAt: new Date(now - 10_000).toISOString(),
        updatedAt: new Date(now - 10_000).toISOString(),
      },
    ],
    [
      'p-race-2',
      {
        id: 'p-race-2',
        channelId: channel.id,
        kind: 'pairing_request',
        code: 'RACE0002',
        externalSenderId: 'ou_race_2',
        externalSenderName: 'Race User 2',
        role: 'collaborator',
        status: 'pending',
        expiresAt: new Date(now + 3600_000).toISOString(),
        createdAt: new Date(now - 10_000).toISOString(),
        updatedAt: new Date(now - 10_000).toISOString(),
      },
    ],
  ]);

  let storeUpdateCalls = 0;
  let findCallsForRace1 = 0;
  let releaseBothReaders: (() => void) | null = null;
  const bothReadersReady = new Promise<void>((resolve) => {
    releaseBothReaders = resolve;
  });

  const service = createChannelService({
    store: {
      getByOwner: async () => channel,
      findPairingById: async (_chId: string, pairingId: string) => {
        const snap = pairings.get(pairingId);
        if (pairingId === 'p-race-1' && snap?.status === 'pending') {
          findCallsForRace1 += 1;
          if (findCallsForRace1 === 2) releaseBothReaders?.();
          await bothReadersReady;
        }
        return snap ? { ...snap } : null;
      },
      updatePairingStatus: async (_chId: string, pairingId: string, status: ChannelPairingRecord['status']) => {
        // Atomic compare-and-swap matching pg-store WHERE status = 'pending' AND expires_at > NOW()
        const rec = pairings.get(pairingId);
        if (!rec) return null;
        if (
          (status === 'approved' || status === 'rejected' || status === 'used')
          && (rec.status !== 'pending' || Date.parse(rec.expiresAt) <= Date.now())
        ) {
          return null;
        }
        const updated = { ...rec, status };
        pairings.set(pairingId, updated);
        return { ...updated };
      },
      update: async (_o: ChannelOwner, _id: string, patch: Partial<DecryptedChannel>) => {
        storeUpdateCalls += 1;
        channel = { ...channel, ...patch, config: patch.config ?? channel.config };
        return channel;
      },
      listPairings: async () => [...pairings.values()],
    } as never,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });

  // 1. Concurrent approve vs reject on the exact same pending pairing: only one wins; loser throws 409 without clobbering!
  const [approveRes, rejectRes] = await Promise.allSettled([
    service.decidePairing(owner, channel.id, 'p-race-1', true),
    service.decidePairing(owner, channel.id, 'p-race-1', false),
  ]);
  assert.equal(approveRes.status, 'fulfilled');
  assert.equal(rejectRes.status, 'rejected');
  assert.ok(isCloudError(rejectRes.reason) && rejectRes.reason.status === 409 && rejectRes.reason.details?.errorCode === 'PAIRING_ALREADY_DECIDED');
  assert.equal(pairings.get('p-race-1')?.status, 'approved');
  assert.equal(storeUpdateCalls, 1);
  assert.deepEqual(channel.config.allowedSenders, ['ou_race_1']);

  // 2. Concurrent expiry between findPairingById and atomic updatePairingStatus throws 410 PAIRING_EXPIRED without mutating allowedSenders
  const prevFind = pairings.get('p-race-2')!;
  const expiringService = createChannelService({
    store: {
      getByOwner: async () => channel,
      findPairingById: async () => ({ ...pairings.get('p-race-2')! }),
      updatePairingStatus: async (_chId: string, _pairingId: string, status: ChannelPairingRecord['status']) => {
        if (status === 'approved') {
          // Simulate TTL ticking past expiresAt right before the atomic UPDATE runs
          pairings.set('p-race-2', { ...prevFind, expiresAt: new Date(Date.now() - 1000).toISOString() });
          return null;
        }
        const expired = { ...pairings.get('p-race-2')!, status };
        pairings.set('p-race-2', expired);
        return expired;
      },
      update: async () => {
        storeUpdateCalls += 1;
        return channel;
      },
      listPairings: async () => [],
    } as never,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
  });
  await assert.rejects(
    () => expiringService.decidePairing(owner, channel.id, 'p-race-2', true),
    (err: unknown) => isCloudError(err) && err.code === 'PAIRING_EXPIRED' && err.status === 410,
  );
  assert.equal(storeUpdateCalls, 1, 'Expired atomic transition must not mutate channel allowedSenders');

  // 3. Verify pg-store.updatePairingStatus compiles atomic WHERE status = 'pending' AND expires_at > now
  const pgDialect = new PgDialect();
  const capturedWheres: Array<{ sql: string; params: unknown[] }> = [];
  const fakeDb = {
    update: () => ({
      set: () => ({
        where: (cond: SQL) => {
          capturedWheres.push(pgDialect.sqlToQuery(cond));
          return { returning: async () => [] };
        },
      }),
    }),
  };
  const pgStore = createPgChannelStore(
    fakeDb as never,
    new ChannelCredentialCipher({
      AUTH_MODE: 'dev',
      ALLOW_INSECURE_DEV_AUTH: true,
      NODE_ENV: 'test',
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:' + 'k'.repeat(32),
    }),
  );
  assert.equal(await pgStore.updatePairingStatus('ch-1', 'pair-1', 'approved'), null);
  assert.equal(await pgStore.updatePairingStatus('ch-1', 'pair-1', 'rejected'), null);
  assert.equal(await pgStore.updatePairingStatus('ch-1', 'pair-1', 'expired'), null);
  assert.equal(capturedWheres.length, 3);
  for (const decisionWhere of [capturedWheres[0]!, capturedWheres[1]!]) {
    assert.match(decisionWhere.sql, /"channel_id" = \$/i);
    assert.match(decisionWhere.sql, /"id" = \$/i);
    assert.match(decisionWhere.sql, /"status" = \$/i);
    assert.match(decisionWhere.sql, /"expires_at" > \$/i);
    assert.ok(decisionWhere.params.includes('pending'));
  }
  assert.match(capturedWheres[2]!.sql, /"status" = \$/i);
  assert.doesNotMatch(capturedWheres[2]!.sql, /"expires_at" > \$/i);
  assert.ok(capturedWheres[2]!.params.includes('pending'));
});

// =========================================================================
// P1 #7: heartbeat rejects non-running (queued/cancelled/completed/failed) jobs
// =========================================================================
test('P1 #7: heartbeat rejects queued jobs in both Redis JOB_HEARTBEAT_LUA and in-memory port so stalled replicas cannot resurrect reaped jobs', async () => {
  // 1. Redis port
  const fake = createFakeTurnJobRedis();
  const redisPort = createRedisCloudTurnJobPort(fake.redis, { jobLeaseTtlMs: 250, maxJobAttempts: 3 });
  const queued = await redisPort.submit({
    idempotencyKey: 'hb-reject-queued-redis',
    workspaceId: 'ws-hb7',
    channelId: 'ch-hb7',
    payload: { kind: 'run_turn' },
  });

  // Queued job must reject heartbeat and stay queued with no lease entry
  assert.equal(await redisPort.heartbeat(queued.id), false);
  assert.equal((await redisPort.getJob!(queued.id))?.status, 'queued');
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.has(queued.id) ?? false, false);

  // Claim -> running accepts heartbeat
  const claimed = await redisPort.claimNextJob!();
  assert.equal(claimed?.id, queued.id);
  assert.equal(await redisPort.heartbeat(queued.id), true);

  // Requeue (back to queued) -> stale replica heartbeat MUST be rejected!
  await redisPort.requeueJob!(queued.id);
  assert.equal((await redisPort.getJob!(queued.id))?.status, 'queued');
  assert.equal(await redisPort.heartbeat(queued.id), false);
  assert.equal((await redisPort.getJob!(queued.id))?.status, 'queued');
  assert.equal(fake.zsets.get(TURN_JOB_REDIS_KEYS.JOB_LEASES_KEY)?.has(queued.id) ?? false, false);

  // Completed / cancelled / failed also reject heartbeat
  await redisPort.claimNextJob!();
  await redisPort.completeJob!(queued.id, { ok: true });
  assert.equal(await redisPort.heartbeat(queued.id), false);

  // 2. In-memory port parity
  const memPort = createInMemoryCloudTurnJobPort({ jobLeaseTtlMs: 50, maxJobAttempts: 3 });
  const memJob = await memPort.submit({
    idempotencyKey: 'hb-reject-queued-mem',
    workspaceId: 'ws-hb7',
    channelId: 'ch-hb7',
    payload: { kind: 'run_turn' },
  });
  assert.equal(await memPort.heartbeat(memJob.id), false);
  assert.equal((await memPort.getJob!(memJob.id))?.status, 'queued');
  await memPort.claimNextJob!();
  assert.equal(await memPort.heartbeat(memJob.id), true);
  await memPort.requeueJob!(memJob.id);
  assert.equal(await memPort.heartbeat(memJob.id), false);
  assert.equal((await memPort.getJob!(memJob.id))?.status, 'queued');
});

// =========================================================================
// Polish: fenced revocation audit skip & stale approval title parity
// =========================================================================
test('Polish: deliverChannelCallback skips duplicate revocation audit when markCallbackFailed returns null, and runtime-mutations uses Approval check when ok is false', async () => {
  // 1. worker-channels: fenced markCallbackFailed -> null skips recordMessage audit
  let auditCalls = 0;
  const outcome = await deliverChannelCallback(
    {
      deliveryId: 'cb-stale-revoke',
      jobId: 'job-stale-revoke',
      channelId: 'ch-revoked',
      originSenderId: 'ou_removed',
      status: 'delivering',
      attempts: 1,
      leaseToken: 'stale-token',
      payload: { chatId: 'oc_1', text: 'hello' },
      updatedAt: new Date().toISOString(),
    },
    {
      turnJobs: {
        markCallbackDelivered: async () => null,
        markCallbackFailed: async () => null,
        scheduleCallbackRetry: async () => null,
      },
      store: {
        getByIdPublic: async () => makeTestChannel({ id: 'ch-revoked', enabled: false }),
        recordMessage: async () => {
          auditCalls += 1;
          return {} as never;
        },
      },
      workerId: 'w-stale',
    },
  );
  assert.equal(outcome, 'failed');
  assert.equal(auditCalls, 0, 'Must not emit duplicate revocation audit when markCallbackFailed is fenced off');

  // 2. runtime-mutations: stale approval returns 'Approval check' title when res.data.ok === false
  const appended: Array<{ title?: string; text: string }> = [];
  const mockPaStore = {
    getProfile: async () => ({ activeWorkerChatId: 'chat-stale' }),
    appendMessage: async (_owner: unknown, msg: { title?: string; text: string }) => {
      appended.push(msg);
    },
    upsertActivity: async () => ({}),
  } as never;
  const mockPaSessions = {
    listSessions: async () => [],
    inspectSession: async () => ({
      chatId: 'chat-stale',
      title: 'Stale',
      state: 'idle' as const,
      digest: '',
      messageCount: 1,
      artifactCount: 0,
      artifacts: [],
      approvals: [],
      pendingApprovalCount: 0,
      updatedAt: new Date().toISOString(),
    }),
    searchSessions: async () => [],
    createAndRunSession: async () => { throw new Error('unused'); },
    sendToSession: async () => { throw new Error('unused'); },
    stopSession: async () => {},
    answerSessionApproval: async () => { throw new Error('unused'); },
    renameSession: async () => true,
  };
  const mutations = createRuntimeMutations({
    store: mockPaStore,
    sessions: mockPaSessions,
    publicOrigin: 'https://cloud.example.test',
    ctxFor: (owner) => ({
      owner,
      store: mockPaStore,
      sessions: mockPaSessions,
      publicOrigin: 'https://cloud.example.test',
    }),
    withOwnerTurnLock: async (_o, fn) => fn(),
    buildState: async () => ({} as never),
    appendAuditBestEffort: async () => null,
  });

  await mutations.runSessionAction(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-stale',
    { action: 'approve', approvalId: 'stale-approval-id' },
  );
  assert.equal(appended.length, 1);
  assert.equal(appended[0]?.title, 'Approval check');
});

test('Open Feishu drops stale owner work at queue, completion, callback and retry boundaries', async () => {
  for (const phase of ['queued', 'running', 'callback', 'retry', 'same-owner', 'ordinary']) {
    const port = createInMemoryCloudTurnJobPort();
    const channel = makeTestChannel({ config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open', ownerSenderId: 'ou_A', allowedSenders: ['ou_A', 'ou_B'],
    }) });
    const owner = { workspaceId: channel.workspaceId, ownerId: channel.ownerId };
    const replace = () => {
      channel.config.ownerSenderId = phase === 'same-owner' ? 'ou_A' : 'ou_B';
      channel.config.ownerBindingId = 'changed';
    };
    const store = { getByIdPublic: async () => channel, upsertSession: async () => ({}) };
    let runs = 0;
    const run = async () => {
      runs++;
      if (phase === 'running') replace();
      return { chatId: 'chat', state: 'idle' as const, assistantText: 'result', approvals: [], artifacts: [] };
    };
    const runner = { runTurn: run } as never;
    const handle = createTurnJobConsumerHandler({
      turnJobs: port, runner, sessions: { createAndRunSession: run } as never,
      routerDeps: { store: store as never, coordinator: createLocalChannelCoordinator(), runner, publicOrigin: 'https://studio.example.test' },
    });
    const job = await port.submit({
      channelId: channel.id, workspaceId: owner.workspaceId, originSenderId: 'ou_A', idempotencyKey: phase,
      payload: { kind: phase === 'ordinary' ? 'run_turn' : 'pa_start_async', owner, input: {
        channelId: channel.id, title: phase, text: 'hello', requestId: phase,
        inboundContext: { platform: 'feishu', chatId: 'oc_A', senderId: 'ou_A', threadKey: 'oc_A', chatType: 'dm' },
      } },
    });
    if (phase === 'queued' || phase === 'ordinary') replace();
    await handle((await port.claimNextJob!())!);
    assert.equal(runs, phase === 'queued' ? 0 : 1, phase);
    const cb = (await port.claimPendingCallbacks!(1))[0];
    if (phase === 'queued' || phase === 'running') {
      assert.equal(cb, undefined);
      assert.equal((await port.getJob!(job.id))?.error, 'channel_access_revoked');
      continue;
    }
    assert.ok(cb, phase);
    let sends = 0;
    const deliver = () => deliverChannelCallback(cb, {
      turnJobs: port, store, workerId: 'worker', callbackWebhookUrl: 'https://example.test/callback',
      fetchImpl: async () => { sends++; return new Response('', { status: phase === 'retry' ? 503 : 200 }); },
    });
    if (phase === 'retry') {
      assert.equal(await deliver(), 'retrying');
      assert.equal(sends, 1);
      sends = 0;
    }
    replace();
    assert.equal(await deliver(), phase === 'ordinary' ? 'delivered' : 'failed', phase);
    assert.equal(sends, phase === 'ordinary' ? 1 : 0);
  }
});

test('Stalled receipt enqueue leaves the result and callback available, without a second add', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const channel = makeTestChannel({ config: normalizeChannelConfig('feishu', {
    accessPolicy: 'open', ownerSenderId: 'ou_owner',
  }) });
  const owner = { workspaceId: channel.workspaceId, ownerId: channel.ownerId };
  const runner = { runTurn: async () => ({
    chatId: 'chat', state: 'idle', assistantText: 'result', approvals: [], artifacts: [], mediaRequestIds: ['media'],
  }) } as never;
  const store = { getByIdPublic: async () => channel, getByOwner: async () => channel, upsertSession: async () => ({}) };
  const submitted = await port.submit({
    channelId: channel.id, workspaceId: owner.workspaceId, originSenderId: 'ou_guest', idempotencyKey: 'stall',
    payload: { kind: 'run_turn', owner, input: {
      channelId: channel.id, title: 'group', text: 'hello', requestId: 'stall',
      inboundContext: { platform: 'feishu', chatId: 'oc_group', senderId: 'ou_guest', threadKey: 'oc_group', chatType: 'group' },
    } },
  });
  let adds = 0;
  let finish!: () => void;
  const stalled = new Promise<void>(resolve => { finish = resolve; });
  const handle = createTurnJobConsumerHandler({
    turnJobs: port, runner, sessions: {} as never,
    routerDeps: { store: store as never, coordinator: createLocalChannelCoordinator(), runner, publicOrigin: 'https://studio.example.test',
      queueUsage: async () => { adds++; await stalled; } },
  });
  const start = Date.now();
  const pending = handle((await port.claimNextJob!())!);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(adds, 1);
  assert.equal((await port.getJob!(submitted.id))?.status, 'completed');
  assert.ok(await port.getCallback!('cb-' + submitted.id));
  await pending;
  assert.ok(Date.now() - start < 2500);
  finish();
  await stalled;
  assert.equal(adds, 1);
});

test('Feishu private callback stops after upload, during retry and on fallback, including same-account replacement', async () => {
  for (const phase of ['upload', 'backoff', 'fallback', 'same-account', 'unchanged']) {
    const port = createInMemoryCloudTurnJobPort();
    const channel = makeTestChannel({ config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open', ownerSenderId: 'ou_A', ownerBindingId: 'original',
    }) });
    const payload: OutboundChannelMessage = {
      chatId: 'oc_A', text: 'Private result', threadId: 'omt_A', replyToMessageId: 'om_A',
      progressMessageId: 'om_progress', forceCard: true,
      contextMeta: { requiresOwner: true, ownerBindingId: 'original' },
      media: [{ kind: 'video', filename: 'video.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-sim-bytes') }],
    };
    await port.enqueueCallback!({ deliveryId: 'cb-' + phase, jobId: phase, originSenderId: 'ou_A',
      channelId: channel.id, platform: 'feishu', payload });
    const [callback] = await port.claimPendingCallbacks!(1);
    let uploads = 0, patches = 0, attachments = 0, stale = 0;
    const replace = () => {
      channel.config.ownerSenderId = phase === 'same-account' ? 'ou_A' : 'ou_B';
      channel.config.ownerBindingId = 'next';
    };
    const outcome = await deliverChannelCallback(callback!, {
      turnJobs: port, store: { getByIdPublic: async () => channel }, workerId: 'test',
      fetchImpl: async (input, init) => {
        if (channel.config.ownerBindingId !== 'original') stale++;
        if (String(input).includes('/files')) {
          uploads++;
          if (phase === 'upload' || (phase === 'fallback' && uploads === 2)) replace();
          return Response.json({ code: 0, data: { file_key: 'file_test' } });
        }
        if (init?.method === 'PATCH') {
          patches++;
          if (phase === 'fallback') return Response.json({ code: 230099 }, { status: 400 });
          if (patches === 1 && phase !== 'upload') {
            if (phase !== 'unchanged') setTimeout(replace, 1);
            return new Response(null, { status: 429, headers: { 'retry-after': '0.02' } });
          }
        }
        if (String(input).endsWith('/om_A/reply')) attachments++;
        return Response.json({ code: 0, tenant_access_token: 'mock', data: { message_id: 'om_done' } });
      },
    });
    assert.equal(uploads, phase === 'fallback' ? 2 : 1, phase);
    assert.equal(stale, 0, phase);
    assert.equal(attachments, phase === 'unchanged' ? 1 : 0, phase);
    assert.equal(outcome, phase === 'unchanged' ? 'delivered' : 'failed', phase);
    if (phase !== 'unchanged') assert.equal((await port.getCallback!(callback!.deliveryId))?.error, 'channel_access_revoked');
  }
});

test('Queued direct and Personal Agent approvals cannot execute or reply after Feishu rebind', async () => {
  for (const mode of ['direct', 'personal']) {
    for (const phase of ['queued', 'during', 'unchanged']) {
      const port = createInMemoryCloudTurnJobPort();
      const channel = makeTestChannel({ config: normalizeChannelConfig('feishu', {
        accessPolicy: 'open', ownerSenderId: 'ou_A', ownerBindingId: 'original',
      }) });
      const owner = { ownerId: channel.ownerId, workspaceId: channel.workspaceId };
      const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 2000 });
      const ctx = { platform: 'feishu' as const, channelId: channel.id, senderId: 'ou_A', chatType: 'dm' as const,
        chatId: 'oc_A', threadKey: 'oc_A', contextMeta: { ownerBindingId: 'original' }, durableCallbackHandled: false };
      const pending = runWithChannelInboundContext(ctx, () => mode === 'direct'
        ? bridge.runner.answerApproval(owner, 'chat', 'approval', true)
        : bridge.sessions.answerSessionApproval(owner, 'chat', 'approval', true)).catch(err => err);
      await new Promise(resolve => setImmediate(resolve));
      const job = (await port.claimNextJob!())!;
      assert.equal(job.channelId, channel.id);
      assert.equal(job.originSenderId, 'ou_A');
      let calls = 0;
      const replace = () => { channel.config.ownerBindingId = 'replacement'; channel.config.ownerSenderId = 'ou_B'; };
      const approve = async () => {
        calls++;
        if (phase === 'during') replace();
        return { chatId: 'chat', state: 'idle', assistantText: 'private', approvals: [], artifacts: [] };
      };
      const runner = { answerApproval: approve } as never;
      const handler = createTurnJobConsumerHandler({
        turnJobs: port, runner, sessions: { answerSessionApproval: approve } as never,
        routerDeps: { store: { getByIdPublic: async () => channel } as never, runner,
          coordinator: createLocalChannelCoordinator(), publicOrigin: 'https://studio.example.test' },
      });
      if (phase === 'queued') replace();
      await handler(job);
      await pending;
      assert.equal(calls, phase === 'queued' ? 0 : 1);
      const finished = await port.getJob!(job.id);
      if (phase !== 'unchanged') assert.equal(finished?.error, 'channel_access_revoked');
      else assert.equal(finished?.status, 'completed');
      const callbacks = await port.claimPendingCallbacks!(2);
      assert.equal(callbacks.length, mode === 'direct' && phase === 'unchanged' ? 1 : 0);
    }
  }
});

test('Feishu manual approval has one durable group result and one original-author receipt on both sides of the sync timeout', async () => {
  const { handleChannelSlashCommand } = await import('../../src/channels/router-commands.ts');
  const { usageOriginKey } = await import('../../src/channels/feishu-usage.ts');
  for (const delay of [0, 60]) {
    const channel = makeTestChannel({ config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open', paidGenerationPolicy: 'ask', ownerSenderId: 'ou_A', ownerBindingId: 'v1',
    }) });
    const owner = { ownerId: channel.ownerId, workspaceId: channel.workspaceId };
    const port = createInMemoryCloudTurnJobPort();
    const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 20 });
    const coordinator = createLocalChannelCoordinator();
    const event = {
      channelId: channel.id, platform: 'feishu' as const, chatId: 'oc_group', threadKey: 'oc_group',
      eventId: 'approve', senderId: 'ou_A', chatType: 'group' as const, isMentioned: true, text: '/approve',
      interactionAction: { kind: 'approve' as const, sessionId: 'chat', targetId: 'paid' },
    };
    await coordinator.saveRequest!(usageOriginKey(event, 'chat', 'paid'), { ...event, senderId: 'ou_author' }, 300);
    let approvals = 0, sends = 0;
    const receipts: import('../../src/channels/feishu-usage.ts').ReceiptJob[] = [];
    const store = { getByOwner: async () => channel, getByIdPublic: async () => channel };
    const runner = { ...bridge.runner, getChat: async () => ({
      chatId: 'chat', state: 'waiting' as const, assistantText: '', artifacts: [], approvals: [{ id: 'paid', title: 'Image' }],
    }) };
    const deps = { runner, coordinator, store: store as never, publicOrigin: 'https://studio.example.test',
      queueUsage: async (job: typeof receipts[number]) => { receipts.push(job); } };
    const fetchImpl: typeof fetch = async (url, init) => {
      if (String(url).includes('/messages')) {
        sends++;
        assert.match(String(init?.body), /oc_group/);
      }
      return Response.json({ code: 0, tenant_access_token: 'mock', data: { message_id: 'om_result' } });
    };
    const handle = createTurnJobConsumerHandler({
      turnJobs: port, routerDeps: deps, sessions: {} as never,
      runner: { ...runner, answerApproval: async () => {
        approvals++;
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        return { chatId: 'chat', state: 'idle', assistantText: 'image ready', artifacts: [], approvals: [], mediaRequestIds: ['paid-media'] };
      } },
    });
    const reply = await handleChannelSlashCommand({ deps, fetchImpl, owner, channel, event, cmd: 'approve', cmdArgs: 'paid',
      existingSession: null, dryRun: false, isCollaborator: false, adapter: getChannelAdapter('feishu') });
    assert.deepEqual(reply?.replies, []);
    const job = (await port.claimNextJob!())!;
    await handle(job);
    assert.equal((await port.getJob!(job.id))?.status, 'completed');
    const pending = await port.claimPendingCallbacks!(5);
    assert.equal(pending.length, 1);
    assert.equal(await deliverChannelCallback(pending[0]!, { turnJobs: port, store, workerId: 'test', fetchImpl }), 'delivered');
    assert.equal(approvals, 1);
    assert.equal(sends, 1);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0]!.recipient, 'ou_A');
    assert.equal(receipts[0]!.senderId, 'ou_author');
    assert.deepEqual(receipts[0]!.ids, ['paid-media']);
    assert.equal((await port.claimPendingCallbacks!(5)).length, 0);
  }
});
