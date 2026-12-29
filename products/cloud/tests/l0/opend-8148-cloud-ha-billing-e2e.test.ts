import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';

import { CLOUD_API_PREFIX } from '../../shared/api-paths.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import { InMemoryAuthCache } from '../../src/auth/store.ts';
import { ChannelCredentialCipher } from '../../src/channels/crypto.ts';
import { createPgChannelStore } from '../../src/channels/stores/pg-store.ts';
import { createRedisCloudTurnJobPort } from '../../src/channels/turn-job-port.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import {
  createAmrGatedBrainPort,
  type BillingPreflightBlockedEvent,
} from '../../src/personal-agent/amr-billing.ts';
import { generateProactiveBriefs, type BriefLang } from '../../src/personal-agent/briefs.ts';
import { createHttpLlmBrainPort, resolveEnvLlmConfig } from '../../src/personal-agent/llm-client.ts';
import { buildMemoryDigest } from '../../src/personal-agent/memory-digest.ts';
import { createPgPersonalAgentStore } from '../../src/personal-agent/pg-store.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import type {
  ChannelSuperAgentTurnResult,
  PersonalAgentSessionsPort,
} from '../../src/personal-agent/types.ts';
import { createFeishuSimulator, nodeHttpFetch } from '../harness/channel-simulator.ts';
import type { ReplicaProcessHandle } from '../harness/dual-replica-env.ts';
import {
  createFakeAmrBillingServer,
  type FakeAmrBillingServer,
} from '../harness/fake-amr-billing.ts';
import {
  buildTestConfig,
  fetchJson,
  INTERNAL_TOKEN,
  KEK_V1,
  setupCloudE2eContext,
  STUB_STORAGE,
  teardownCloudE2eContext,
  TEST_APP_ORIGIN,
  waitUntil,
  WORKER_CHANNELS_SCRIPT,
  type CloudE2eContext,
} from '../harness/opend-8148-e2e-helpers.ts';

const FEISHU_OPEN_ORIGIN = ['https://open', 'feishu', 'cn'].join('.');
const CLOUD_PA_BASE = `${CLOUD_API_PREFIX}/personal-agent`;

describe('OPEND-8148 Stage 3A (Part 2): Dual-Process Worker HA & AMR Billing / Personal-Agent Suite', () => {
  let ctx: CloudE2eContext;

  before(async () => {
    ctx = await setupCloudE2eContext();
  });

  after(async () => {
    await teardownCloudE2eContext(ctx);
  });

  // =========================================================================
  // Group F: Real Dual OS Subprocess worker-channels.ts HA
  // =========================================================================
  describe('Group F: Real Dual OS Subprocess worker-channels.ts HA', () => {
    it('fails closed without KEK, enforces single-active Redis lease across 2 real OS subprocesses, hands over <=20s on SIGTERM, and delivers durable callback once after SIGKILL', async () => {
      const badWorker = ctx.env.spawnReplica({
        name: 'worker-no-kek',
        scriptPath: WORKER_CHANNELS_SCRIPT,
        env: {
          NODE_ENV: 'production',
          PORT: '0',
          DATABASE_URL: ctx.env.databaseUrl,
          REDIS_URL: ctx.env.redisUrl,
          CHANNEL_CREDENTIAL_ENCRYPTION_KEY: '',
          CHANNEL_CREDENTIAL_ENCRYPTION_KEYS: '',
        },
      });
      const badExit = await badWorker.waitForExit(10_000);
      assert.notEqual(badExit.code, 0, 'worker-channels must exit non-zero when KEK is missing');

      const feishuSim = await createFeishuSimulator();
      const cipher = new ChannelCredentialCipher({
        AUTH_MODE: 'oidc',
        ALLOW_INSECURE_DEV_AUTH: false,
        NODE_ENV: 'production',
        APP_DEPLOYMENT_MODE: 'cloud',
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
      });
      const store = createPgChannelStore(ctx.dbHandle.db, cipher);
      const haChannel = await store.create({
        id: randomUUID(),
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'feishu',
        name: 'HA Dual Process Feishu',
        enabled: true,
        transport: 'feishu_ws',
        config: normalizeChannelConfig('feishu', { domain: 'feishu' }),
        credentials: {
          appId: 'cli_ha_dual',
          appSecret: ['sec', 'ha', 'dual', '1234567890'].join('_'),
        },
        botIdentity: null,
        webhookSecretHash: null,
      });

      const receivedCallbacks: Array<{ deliveryId: string; workerId: string; payload: unknown }> = [];
      let blockCallbackFirstWorkerId: string | null = null;
      let holdCallbackRelease: (() => void) | null = null;
      let callbackHitActiveResolve: (() => void) | null = null;
      const callbackHitActive = new Promise<void>((resolve) => {
        callbackHitActiveResolve = resolve;
      });

      const callbackServer = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.from(c)));
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            deliveryId: string;
            workerId: string;
            payload: unknown;
          };
          if (blockCallbackFirstWorkerId && body.workerId === blockCallbackFirstWorkerId) {
            callbackHitActiveResolve?.();
            holdCallbackRelease = () => {
              if (!res.writableEnded) {
                res.writeHead(500);
                res.end();
              }
            };
            return;
          }
          receivedCallbacks.push(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        });
      });
      await new Promise<void>((resolve) => callbackServer.listen(0, '127.0.0.1', () => resolve()));
      const cbPort = (callbackServer.address() as AddressInfo).port;
      const callbackUrl = `http://127.0.0.1:${cbPort}/callback`;

      const workerBaseEnv = (instanceId: string) => ({
        NODE_ENV: 'production',
        PORT: '0',
        WORKER_ROLE: 'channels',
        DATABASE_URL: ctx.env.databaseUrl,
        REDIS_URL: ctx.env.redisUrl,
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
        CHANNELS_WORKER_INSTANCE_ID: instanceId,
        CHANNELS_RECONCILE_INTERVAL_MS: '350',
        CHANNELS_LEASE_TTL_MS: '3000',
        CHANNELS_LEASE_RENEW_MS: '900',
        CHANNELS_CALLBACK_POLL_MS: '200',
        CHANNELS_CALLBACK_LOCK_TTL_MS: '1200',
        CHANNELS_CALLBACK_WEBHOOK_URL: callbackUrl,
        CHANNELS_PLATFORM_API_OVERRIDES: JSON.stringify({
          [FEISHU_OPEN_ORIGIN]: feishuSim.httpBaseUrl,
        }),
      });

      const workers: ReplicaProcessHandle[] = [];
      try {
        const w1 = ctx.env.spawnReplica({
          name: 'worker-ha-1',
          scriptPath: WORKER_CHANNELS_SCRIPT,
          env: workerBaseEnv('worker-ha-1'),
        });
        const w2 = ctx.env.spawnReplica({
          name: 'worker-ha-2',
          scriptPath: WORKER_CHANNELS_SCRIPT,
          env: workerBaseEnv('worker-ha-2'),
        });
        workers.push(w1, w2);

        const [ready1, ready2] = await Promise.all([
          w1.waitForEvent((e) => e.event === 'worker_channels_ready', 15_000),
          w2.waitForEvent((e) => e.event === 'worker_channels_ready', 15_000),
        ]);
        const port1 = Number(ready1.port);
        const port2 = Number(ready2.port);
        assert.ok(port1 > 0 && port2 > 0 && port1 !== port2);

        for (const p of [port1, port2]) {
          const hz = await fetchJson(`http://127.0.0.1:${p}/healthz`);
          assert.equal(hz.status, 200);
          assert.equal(hz.body.ok, true);
          const rz = await fetchJson(`http://127.0.0.1:${p}/readyz`);
          assert.equal(rz.status, 200);
          assert.equal(rz.body.ok, true);
        }

        await feishuSim.waitForWsConnection(10_000);
        type WorkerSlot = { handle: ReplicaProcessHandle; id: string; port: number };
        const slots: { active: WorkerSlot | null; standby: WorkerSlot | null } = {
          active: null,
          standby: null,
        };

        await waitUntil(async () => {
          const [r1, r2] = await Promise.all([
            fetchJson(`http://127.0.0.1:${port1}/readyz`),
            fetchJson(`http://127.0.0.1:${port2}/readyz`),
          ]);
          const c1 = Number((r1.body.channels as { leasedChannels: number }).leasedChannels);
          const c2 = Number((r2.body.channels as { leasedChannels: number }).leasedChannels);
          if (c1 + c2 === 1) {
            if (c1 === 1) {
              slots.active = { handle: w1, id: 'worker-ha-1', port: port1 };
              slots.standby = { handle: w2, id: 'worker-ha-2', port: port2 };
            } else {
              slots.active = { handle: w2, id: 'worker-ha-2', port: port2 };
              slots.standby = { handle: w1, id: 'worker-ha-1', port: port1 };
            }
            return true;
          }
          return false;
        }, 10_000, 150, 'single-active lease across 2 worker subprocesses');

        assert.ok(slots.active && slots.standby);
        const activeWorker = slots.active;
        const standbyWorker = slots.standby;
        const leaseKey = `og:channel:lease:${haChannel.id}`;
        assert.equal(await ctx.redis.get(leaseKey), activeWorker.id);

        await new Promise((r) => setTimeout(r, 1_300));
        assert.equal(await ctx.redis.get(leaseKey), activeWorker.id);
        const ttlAfterRenew = await ctx.redis.pttl(leaseKey);
        assert.ok(ttlAfterRenew > 1_000, `Expected renewed lease TTL > 1000ms, got ${ttlAfterRenew}`);

        const failoverStart = Date.now();
        await activeWorker.handle.sendSigterm(10_000);
        await waitUntil(async () => {
          const rz = await fetchJson(`http://127.0.0.1:${standbyWorker.port}/readyz`);
          const leased = Number((rz.body.channels as { leasedChannels: number }).leasedChannels);
          const holder = await ctx.redis.get(leaseKey);
          return leased === 1 && holder === standbyWorker.id;
        }, 20_000, 150, 'standby takeover after SIGTERM');
        const failoverMs = Date.now() - failoverStart;
        assert.ok(failoverMs <= 20_000, `SIGTERM failover took ${failoverMs}ms (>20s limit)`);

        const w3 = ctx.env.spawnReplica({
          name: 'worker-ha-3',
          scriptPath: WORKER_CHANNELS_SCRIPT,
          env: workerBaseEnv('worker-ha-3'),
        });
        workers.push(w3);
        const ready3 = await w3.waitForEvent((e) => e.event === 'worker_channels_ready', 15_000);
        const port3 = Number(ready3.port);

        blockCallbackFirstWorkerId = standbyWorker.id;
        const turnJobPort = createRedisCloudTurnJobPort(ctx.redis, { claimLockTtlMs: 1200 });
        const enqueued = await turnJobPort.enqueueCallback!({
          deliveryId: 'dlv_sigkill_recovery_1',
          jobId: 'job_sigkill_1',
          channelId: haChannel.id,
          payload: { text: 'Durable callback after SIGKILL' },
        });
        assert.equal(enqueued.status, 'pending');

        await Promise.race([
          callbackHitActive,
          waitUntil(() => receivedCallbacks.length === 1, 5_000, 50, 'callback delivered'),
        ]);
        const releaseCallback = holdCallbackRelease as (() => void) | null;
        if (receivedCallbacks.length === 0) {
          await standbyWorker.handle.sendSigkill(5_000);
          releaseCallback?.();
        } else {
          await standbyWorker.handle.sendSigkill(5_000);
        }

        await waitUntil(() => receivedCallbacks.length >= 1, 10_000, 100, 'durable callback delivery after SIGKILL');
        await new Promise((r) => setTimeout(r, 600));
        assert.equal(receivedCallbacks.length, 1, 'Durable callback must be delivered strictly once');
        assert.equal(receivedCallbacks[0]!.deliveryId, 'dlv_sigkill_recovery_1');
        assert.equal(receivedCallbacks[0]!.workerId, 'worker-ha-3');

        const finalCb = await turnJobPort.getCallback!('dlv_sigkill_recovery_1');
        assert.equal(finalCb?.status, 'delivered');

        await waitUntil(async () => {
          const rz = await fetchJson(`http://127.0.0.1:${port3}/readyz`);
          return Number((rz.body.channels as { leasedChannels: number }).leasedChannels) === 1
            && (await ctx.redis.get(leaseKey)) === 'worker-ha-3';
        }, 12_000, 150, 'w3 lease takeover after SIGKILL');
      } finally {
        (holdCallbackRelease as (() => void) | null)?.();
        for (const w of workers) {
          if (w.child.exitCode === null && w.child.signalCode === null) {
            await w.sendSigterm(5_000).catch((err) => {
              // fail-open: escalate to SIGKILL when SIGTERM grace window expires
              void err;
              return w.sendSigkill(2_000);
            });
          }
        }
        await new Promise<void>((resolve) => {
          callbackServer.close(() => resolve());
          callbackServer.closeAllConnections?.();
        });
        await feishuSim.close();
        await ctx.dbHandle.db.execute(sql`DELETE FROM channels WHERE id = ${haChannel.id}`);
      }
    });
  });

  // =========================================================================
  // Group G: Odi Brain via Fake AMR Gateway, Billing Preflight, Cloud Export
  //          Redaction, PG 90-Day TTL Purge, Looper P1 & 4x Looper P2
  // =========================================================================
  describe('Group G: Odi Brain via Fake AMR Gateway, Billing Preflight, Export Redaction, 90d TTL, Looper P1 & 4x P2', () => {
    let fakeAmr: FakeAmrBillingServer;

    before(async () => {
      fakeAmr = await createFakeAmrBillingServer();
    });

    after(async () => {
      await fakeAmr?.close();
    });

    it('enforces 100% AMR Model Gateway routing (0 direct keys), x-internal-token only (0 Bearer), B-1/B-4/B-2/B-3/B-5/B-6 with 0 retries', async () => {
      assert.throws(
        () =>
          resolveEnvLlmConfig({
            APP_DEPLOYMENT_MODE: 'cloud',
            OPENAI_API_KEY: ['sk', 'direct', 'forbidden', '123'].join('-'),
            AMR_API_INTERNAL_URL: fakeAmr.baseUrl,
          }),
        (err: unknown) =>
          isCloudError(err) && (err.details as Record<string, unknown> | undefined)?.guardrail === 'cloud_llm_direct_key_forbidden',
      );

      const llmCfg = resolveEnvLlmConfig({
        APP_DEPLOYMENT_MODE: 'cloud',
        AMR_API_INTERNAL_URL: fakeAmr.baseUrl,
        OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
      });
      assert.ok(llmCfg);
      assert.equal(llmCfg!.authMode, 'internal-token');
      assert.equal(llmCfg!.baseUrl, `${fakeAmr.baseUrl}/v1`);

      const alerts: BillingPreflightBlockedEvent[] = [];
      const rawBrain = createHttpLlmBrainPort(
        () => ({ ...llmCfg!, timeoutMs: 600 }),
        nodeHttpFetch,
        { cloudMode: true },
      );
      const gatedBrain = createAmrGatedBrainPort({
        inner: rawBrain,
        amrBaseUrl: fakeAmr.baseUrl,
        internalToken: INTERNAL_TOKEN,
        preflightTimeoutMs: 600,
        fetchImpl: nodeHttpFetch,
        onPreflightBlocked: (evt) => alerts.push(evt),
      });

      const baseTurnReq = {
        owner: { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId },
        instructions: 'You are Odi.',
        contextBlock: '',
        history: [],
        userText: 'Hello Odi via AMR!',
        tools: [],
        executeTool: async () => ({ ok: true, output: {} }),
      };

      fakeAmr.reset();
      fakeAmr.setScenario({ scenario: 'B-1', workspaceId: ctx.ownerA.workspaceId });
      const b1Res = await gatedBrain.runTurn(baseTurnReq);
      assert.ok(b1Res && b1Res.text.length > 0);
      const b1State = fakeAmr.getState();
      assert.equal(b1State.counts.preflight, 1);
      assert.equal(b1State.counts.completions, 1);
      assert.equal(b1State.headerViolations.length, 0, 'Must use x-internal-token only and 0 Authorization: Bearer');

      fakeAmr.reset();
      fakeAmr.setScenario({ scenario: 'B-4', workspaceId: ctx.ownerA.workspaceId });
      await assert.rejects(
        () => gatedBrain.runTurn(baseTurnReq),
        (err: unknown) => isCloudError(err) && err.status === 403,
      );
      assert.equal(fakeAmr.getState().counts.completions, 0);

      fakeAmr.reset();
      alerts.length = 0;
      fakeAmr.setScenario({ scenario: 'B-2', workspaceId: ctx.ownerA.workspaceId, statusCode: 422 });
      await assert.rejects(
        () => gatedBrain.runTurn(baseTurnReq),
        (err: unknown) => isCloudError(err) && err.status === 422,
      );
      assert.equal(fakeAmr.getState().counts.completions, 0);
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0]!.reason, 'daily_limit_exceeded');

      fakeAmr.reset();
      alerts.length = 0;
      fakeAmr.setScenario({ scenario: 'B-3', workspaceId: ctx.ownerA.workspaceId });
      await assert.rejects(
        () => gatedBrain.runTurn(baseTurnReq),
        (err: unknown) => isCloudError(err) && err.status === 402,
      );
      assert.equal(fakeAmr.getState().counts.completions, 0);
      assert.equal(alerts.length, 1);
      assert.equal(alerts[0]!.reason, 'insufficient_balance');

      fakeAmr.reset();
      fakeAmr.setScenario({ scenario: 'B-5', workspaceId: ctx.ownerA.workspaceId, statusCode: 502, target: 'preflight' });
      await assert.rejects(
        () => gatedBrain.runTurn(baseTurnReq),
        (err: unknown) => isCloudError(err) && err.status === 502 && err.retryable === false,
      );
      assert.equal(fakeAmr.getState().counts.preflight, 1, '5xx must strictly do 0 retries');
      assert.equal(fakeAmr.getState().counts.completions, 0);

      fakeAmr.reset();
      fakeAmr.setScenario({ scenario: 'B-6', workspaceId: ctx.ownerA.workspaceId, target: 'preflight', delayMs: 3_000 });
      await assert.rejects(
        () => gatedBrain.runTurn(baseTurnReq),
        (err: unknown) => isCloudError(err) && err.status === 503,
      );
      assert.equal(fakeAmr.getState().counts.preflight, 1, 'Timeout must strictly do 0 retries');
      assert.equal(fakeAmr.getState().counts.completions, 0);
      assert.equal(fakeAmr.getState().headerViolations.length, 0);
    });

    it('enforces cloud export forced redaction (4 artifact fields), PG 90-day archive TTL purge, Looper P1 single-settlement, and all 4 Looper P2 fixes', async () => {
      const paStore = createPgPersonalAgentStore(ctx.dbHandle.db);
      const owner = { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId };

      const secretToken = ['sk', 'proj', 'ExportSecretToken9876543210abcdef'].join('-');
      const secretBearer = ['om', 'pat', 'deadbeef', '1234567890abcdef1234567890abcdef'].join('_');
      const msgWithSecrets = await paStore.appendMessage(owner, {
        role: 'assistant',
        source: { kind: 'web' },
        text: `Here is your export key ${secretToken} and token ${secretBearer}`,
        links: [{ label: `Link ${secretToken}`, url: `https://example.test/?token=${secretToken}` }],
        artifacts: [
          {
            id: 'art_secret_1',
            title: `Artifact ${secretToken}`,
            kind: 'image',
            url: `https://cdn.example.test/a.png?api_key=${secretToken}`,
            previewUrl: `https://cdn.example.test/p.png?token=${secretBearer}`,
            downloadUrl: `https://cdn.example.test/d.png?secret=${secretToken}`,
          },
        ],
      });

      const config = buildTestConfig(ctx.env, {
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
      });
      const { app, cloudTracking, unregisterShelfBridge } = createApiApp({
        config,
        db: ctx.dbHandle.db,
        checkDbHealth: ctx.dbHandle.checkHealth,
        checkStorageHealth: async () => true,
        storage: STUB_STORAGE,
        queues: {} as never,
        authStore: ctx.authStore,
        authCache: new InMemoryAuthCache(),
        eventBus: ctx.eventBus,
        channelRedis: ctx.redis,
        disableWelcomeBootstrap: true,
      });

      try {
        const exportRes = await app.request(`${CLOUD_PA_BASE}/messages/export?format=json&redactSecrets=false`, {
          headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
        });
        assert.equal(exportRes.status, 200);
        const exportRaw = await exportRes.text();
        assert.equal(exportRaw.includes(secretToken), false, 'Cloud export must scrub OpenAI secret across text, links & all 4 artifact fields');
        assert.equal(exportRaw.includes(secretBearer), false, 'Cloud export must scrub PAT secret across text, links & all 4 artifact fields');

        const jaMemRes = await app.request(`${CLOUD_PA_BASE}/memories`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${ctx.ownerA.pat}`,
            'Content-Type': 'application/json',
            'Accept-Language': 'ja-JP,ja;q=0.9',
          },
          body: JSON.stringify({
            scope: 'user_profile',
            key: 'visual_style',
            content: 'Prefers retro pixel aesthetics',
          }),
        });
        assert.equal(jaMemRes.status, 200);
        const jaBody = (await jaMemRes.json()) as { memoryDigest: string };
        assert.match(jaBody.memoryDigest, /記憶|好み|フォーカス|学習|プロファイル/, 'HTTP mutation state snapshot must preserve Japanese locale');
      } finally {
        unregisterShelfBridge();
        await cloudTracking.shutdown({ timeoutMs: 500 });
      }

      const settleHolder: { fn: ((res: ChannelSuperAgentTurnResult) => Promise<void>) | null } = { fn: null };
      const capturedSends: Array<{
        chatId: string;
        hiddenInstructions?: string;
        attachments?: Array<{ title?: string }>;
      }> = [];
      const capturedStarts: Array<{
        chatId?: string;
        hiddenInstructions?: string;
        attachments?: Array<{ title?: string }>;
      }> = [];

      const sessionsStub: PersonalAgentSessionsPort = {
        async listSessions() {
          return [{
            chatId: 'worker_chat_use_1',
            title: 'Arcade Prototype',
            latestProjectId: 'proj_arcade',
            latestProjectKind: 'game',
            state: 'idle',
            messageCount: 3,
            artifactCount: 1,
            pendingApprovalCount: 0,
            updatedAt: new Date().toISOString(),
            previewText: 'Ready to polish',
          }];
        },
        async inspectSession(_owner, chatId) {
          return {
            chatId,
            title: 'Arcade Prototype',
            latestProjectId: 'proj_arcade',
            latestProjectKind: 'game',
            state: 'idle',
            messageCount: 3,
            artifactCount: 1,
            pendingApprovalCount: 0,
            updatedAt: new Date().toISOString(),
            previewText: 'Ready to polish',
            digest: 'Arcade prototype ready for polish.',
            artifacts: [{ id: 'art_sprite_1', title: 'Sprite Sheet', kind: 'image', url: 'https://cdn.example.test/sprite.png' }],
            approvals: [],
          };
        },
        async searchSessions(ownerArg) {
          return sessionsStub.listSessions(ownerArg);
        },
        async createAndRunSession() {
          return { chatId: 'worker_chat_use_1', state: 'idle', assistantText: 'Done', artifacts: [], approvals: [] };
        },
        async sendToSession(_owner, input) {
          capturedSends.push({
            chatId: input.chatId,
            hiddenInstructions: input.hiddenInstructions,
            attachments: input.attachments?.map((a) => ({ title: a.title })),
          });
          return {
            chatId: input.chatId,
            state: 'idle',
            assistantText: 'Continuation finished with boss theme!',
            artifacts: [{ id: 'art_boss_pack_1', title: 'Boss Theme Pack', kind: 'image', url: 'https://cdn.example.test/boss-pack.png' }],
            approvals: [],
          };
        },
        async startAsyncSession(_owner, input, onSettled) {
          capturedStarts.push({
            chatId: input.chatId,
            hiddenInstructions: input.hiddenInstructions,
            attachments: input.attachments?.map((a) => ({ title: a.title })),
          });
          settleHolder.fn = onSettled;
          return { chatId: input.chatId ?? 'worker_chat_async_1', state: 'running' };
        },
        async stopSession() {},
        async answerSessionApproval() {
          return { chatId: 'worker_chat_use_1', state: 'idle', assistantText: 'Approved', artifacts: [], approvals: [] };
        },
        async renameSession() {
          return true;
        },
      };

      const oldCreatedAt = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
      const oldMsg = await paStore.appendMessage(owner, {
        role: 'user',
        source: { kind: 'web' },
        text: 'Ancient 120-day message to purge',
        createdAt: oldCreatedAt,
      });
      await paStore.updateProfile(owner, {
        compactedDigest: 'Old digest',
        compactedThroughMessageId: oldMsg.id,
        compactedMessageCount: 1,
        compactionCount: 1,
      });

      const purgeRuntime = createPersonalAgentRuntime({
        store: paStore,
        sessions: sessionsStub,
        publicOrigin: TEST_APP_ORIGIN,
        cloudMode: true,
      });
      const purgeResult = await purgeRuntime.purgeExpiredArchive(owner, { retentionDays: 90 });
      assert.ok(purgeResult.purgedCount >= 1);
      assert.equal(await paStore.getMessageById(owner, oldMsg.id), null, '120-day message must be soft-deleted');
      assert.ok(await paStore.getMessageById(owner, msgWithSecrets.id), 'Recent message must survive 90-day TTL purge');
      const repairedProfile = await paStore.getProfile(owner);
      assert.notEqual(repairedProfile.compactedThroughMessageId, oldMsg.id, 'Compaction watermark must be repaired when purged');
      const audits = await paStore.listAuditLogs(owner, 20);
      assert.ok(audits.some((a) => a.action === 'archive.ttl_purge'));

      const owner2 = { workspaceId: ctx.ownerB.workspaceId, ownerId: ctx.ownerB.userId };
      const looperRuntime = createPersonalAgentRuntime({
        store: paStore,
        sessions: sessionsStub,
        publicOrigin: TEST_APP_ORIGIN,
        cloudMode: true,
      });

      await looperRuntime.updateProfile(owner2, { persona: 'Retro synthwave game director persona.' });

      const secretMem = ['sk', 'proj', 'AutoMemorySecretLeakCheck1234567890abcd'].join('-');
      await looperRuntime.handleTurn(owner2, {
        text: `Remember that I prefer pixel art with key ${secretMem}`,
      });
      const actsAfterMem = await paStore.listActivities(owner2);
      for (const act of actsAfterMem) {
        assert.equal(JSON.stringify(act).includes(secretMem), false, 'Auto-memory activity must scrub sensitive secrets');
      }

      const useRes = await looperRuntime.handleTurn(
        owner2,
        { text: '/use worker_chat_use_1 add boss music and polish sprites' },
        { kind: 'web' },
        {
          attachments: [
            {
              id: 'att_1',
              kind: 'image',
              title: 'boss-theme.png',
              mimeType: 'image/png',
              sizeBytes: 128,
            },
          ],
        },
      );
      assert.ok(useRes.assistantMessage);
      assert.equal(capturedSends.length, 1);
      assert.equal(capturedSends[0]!.chatId, 'worker_chat_use_1');
      assert.deepEqual(capturedSends[0]!.attachments, [{ title: 'boss-theme.png' }]);
      assert.match(capturedSends[0]!.hiddenInstructions ?? '', /Retro synthwave game director persona/);
      assert.equal(useRes.assistantMessage.artifacts?.[0]?.title, 'Boss Theme Pack');

      const asyncRes = await looperRuntime.handleTurn(
        owner2,
        { text: 'Create a retro pixel-art space shooter playable game with 3 stages and synthwave boss battles' },
        { kind: 'web' },
      );
      assert.ok(asyncRes.assistantMessage);
      assert.equal(capturedStarts.length, 1);
      assert.match(capturedStarts[0]!.hiddenInstructions ?? '', /Retro synthwave game director persona/);
      assert.ok(settleHolder.fn, 'Expected async worker start with onSettled callback');
      const invokeSettled = settleHolder.fn;

      const msgCountBeforeSettle = (await paStore.listAllMessages(owner2)).length;
      const settledPayload: ChannelSuperAgentTurnResult = {
        chatId: 'worker_chat_async_1',
        state: 'idle',
        assistantText: 'Boss music and sprite polish completed!',
        artifacts: [{ id: 'art_boss_sprite_1', title: 'Polished Boss Sprite', kind: 'image', url: 'https://cdn.example.test/boss.png' }],
        approvals: [],
      };
      await Promise.all([invokeSettled(settledPayload), invokeSettled(settledPayload)]);
      const allMsgsAfterSettle = await paStore.listAllMessages(owner2);
      const settlementMsgs = allMsgsAfterSettle.slice(msgCountBeforeSettle).filter((m) =>
        m.text.includes('Boss music and sprite polish completed!'),
      );
      assert.equal(settlementMsgs.length, 1, 'Looper P1: duplicate onSettled callback must settle strictly once');
      assert.equal(settlementMsgs[0]!.artifacts?.[0]?.title, 'Polished Boss Sprite');

      const all11Locales: BriefLang[] = ['en', 'zh', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt', 'it', 'tr'];
      const digestSet = new Set<string>();
      const briefTitleSet = new Set<string>();
      const sampleSessions = await sessionsStub.listSessions(owner2);
      const sampleMemories = [{
        id: 'm_1',
        scope: 'user_profile' as const,
        key: 'style',
        content: 'Pixel arcade style',
        origin: 'manual' as const,
        updatedAt: new Date().toISOString(),
      }];
      for (const loc of all11Locales) {
        const digest = buildMemoryDigest(sampleMemories, sampleSessions, { name: 'Odi' }, { locale: loc });
        const briefs = generateProactiveBriefs({
          sessions: sampleSessions,
          memories: sampleMemories,
          schedules: [],
          dismissedIds: [],
          feedbackMap: {},
          locale: loc,
        });
        assert.ok(digest.length > 10, `Empty digest for locale ${loc}`);
        assert.ok(briefs.length > 0, `Empty briefs for locale ${loc}`);
        digestSet.add(digest);
        briefTitleSet.add(briefs[0]!.title);
      }
      assert.equal(digestSet.size, 11, 'All 11 locales must render distinct localized memory digests');
      assert.equal(briefTitleSet.size, 11, 'All 11 locales must render distinct localized brief titles');
    });
  });
});
