/**
 * OPEND-8148 Looper Channels Integration & E2E Regression Suite:
 * - Real `createApiApp` wired to `FakeAmrBillingServer` via canonical `/v1/chat/completions` (#5)
 * - Real OS subprocess `worker-channels.ts` executing direct turns through API turn-job consumer
 *   AND owner DM turns through PG-backed Odi + Fake AMR Gateway (#1)
 * - Live PG viewer demotion & read-only workspace write authorization enforcement (#3)
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { CLOUD_API_PREFIX } from '../../shared/api-paths.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import { InMemoryAuthCache } from '../../src/auth/store.ts';
import { createTurnJobConsumerHandler, createWorkerTurnJobBridge, runWithChannelInboundContext } from '../../src/channels/cloud-turn-job-bridge.ts';
import { ChannelCredentialCipher } from '../../src/channels/crypto.ts';
import { createPgChannelStore } from '../../src/channels/stores/pg-store.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import { createRedisCloudTurnJobPort } from '../../src/channels/turn-job-port.ts';
import type { ChannelUploadedAttachment } from '../../src/channels/types.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import { deliverChannelCallback } from '../../src/entrypoints/worker-channels.ts';
import { createPgAuthStore } from '../../src/auth/store.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { createRedisClient } from '../../src/infra/redis.ts';
import { createFeishuSimulator, nodeHttpFetch } from '../harness/channel-simulator.ts';
import {
  listOp8148CnContainers,
  startDualReplicaEnv,
  type DualReplicaEnv,
  type ReplicaProcessHandle,
} from '../harness/dual-replica-env.ts';
import { createFakeAmrBillingServer } from '../harness/fake-amr-billing.ts';
import {
  apiPath,
  buildTestConfig,
  INTERNAL_TOKEN,
  KEK_V1,
  setupCloudE2eContext,
  STUB_STORAGE,
  teardownCloudE2eContext,
  waitUntil,
  WORKER_CHANNELS_SCRIPT,
  type CloudE2eContext,
} from '../harness/opend-8148-e2e-helpers.ts';

const FEISHU_OPEN_ORIGIN = ['https://open', 'feishu', 'cn'].join('.');
const CLOUD_PA_BASE = `${CLOUD_API_PREFIX}/personal-agent`;

describe('OPEND-8148 Looper Channels E2E: Real worker-channels Turn Execution, Fake AMR Wiring & PG Write Authz', () => {
  let ctx: CloudE2eContext;

  before(async () => {
    ctx = await setupCloudE2eContext();
  });

  after(async () => {
    await teardownCloudE2eContext(ctx);
  });

  it('createApiApp wires Odi Brain to Fake AMR canonical /v1/chat/completions with x-internal-token and enforces viewer/read-only authz', async () => {
    const fakeAmr = await createFakeAmrBillingServer();
    fakeAmr.setScenario({
      scenario: 'B-1',
      workspaceId: ctx.ownerA.workspaceId,
      replyContent: 'Fake AMR canonical gateway reply OK',
    });

    let runnerCalls = 0;
    const config = buildTestConfig(ctx.env, {
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
      AMR_API_INTERNAL_URL: fakeAmr.baseUrl,
      OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
    });

    let writeAccessMode: 'writable' | 'read_only' = 'writable';
    let api: ReturnType<typeof createApiApp> | null = null;
    try {
      api = createApiApp({
        config,
        db: ctx.dbHandle.db,
        checkDbHealth: ctx.dbHandle.checkHealth,
        checkStorageHealth: async () => true,
        storage: STUB_STORAGE,
        queues: {} as never,
        authStore: ctx.authStore,
        authCache: new InMemoryAuthCache(),
        amrIdentity: {
          isOneTapConfigured: () => false,
          verifyAndEnrichAuthContext: async (_store: unknown, auth: unknown) => auth,
          lookupIdentity: async () => ({
            kind: 'ok',
            data: {
              user: { id: 'app-user-a-owner', oidcSub: 'oidc:app-user-a-owner', email: 'owner-a@opendesign.test' },
              workspace: {
                id: 'ext-ws-a',
                name: 'Workspace Alpha',
                role: 'owner',
                effectiveWriteAccess: writeAccessMode,
              },
            },
          }),
        } as never,
        eventBus: ctx.eventBus,
        channelRedis: ctx.redis,
        channelFetch: nodeHttpFetch,
        channelTurnJobPollMs: 50,
        channelRunner: {
          runTurn: async () => {
            runnerCalls += 1;
            return { chatId: 'sa-should-not-run', state: 'idle', assistantText: 'blocked', artifacts: [], approvals: [] };
          },
          stopTurn: async () => {},
          answerApproval: async () => ({ chatId: 'sa-1', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        disableWelcomeBootstrap: true,
      });
      // 1. Verify createApiApp -> Fake AMR hits /billing/preflight AND /v1/chat/completions (not legacy model-gateway)
      const turnRes = await api.app.request(`${CLOUD_PA_BASE}/turns`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ctx.ownerA.pat}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Hello Odi via createApiApp' }),
      });
      const turnRaw = await turnRes.text();
      assert.equal(turnRes.status, 200, `Expected 200 from /turns, got ${turnRes.status}: ${turnRaw}`);
      const turnBody = JSON.parse(turnRaw) as {
        assistantMessage?: { text?: string };
        text?: string;
      };
      const replyText = turnBody.assistantMessage?.text ?? turnBody.text ?? JSON.stringify(turnBody);
      assert.match(replyText, /Fake AMR canonical gateway reply OK/);

      const amrState = fakeAmr.getState();
      const requests = amrState.requests;
      const expectedPreflightPath = apiPath('api', 'v1', 'workspaces', ctx.ownerA.workspaceId, 'billing', 'preflight');
      const legacyGatewayPrefix = apiPath('api', 'v1', 'model-gateway');
      assert.ok(
        requests.some((r) => r.path.includes(expectedPreflightPath)),
        'Expected AMR billing preflight call',
      );
      assert.ok(
        requests.some((r) => r.path === '/v1/chat/completions'),
        `Expected canonical /v1/chat/completions call, saw: ${requests.map((r) => r.path).join(', ')}`,
      );
      assert.equal(
        requests.some((r) => r.path.includes(legacyGatewayPrefix)),
        false,
        'Must NOT use legacy model-gateway path',
      );
      assert.equal(amrState.headerViolations.length, 0, 'Must use x-internal-token only (0 Bearer violations)');

      // 2. Verify live PG viewer cannot trigger a channel turn through API wiring
      const cipher = new ChannelCredentialCipher({
        AUTH_MODE: 'oidc',
        ALLOW_INSECURE_DEV_AUTH: false,
        NODE_ENV: 'production',
        APP_DEPLOYMENT_MODE: 'cloud',
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
      });
      const store = createPgChannelStore(ctx.dbHandle.db, cipher);
      const viewerChannel = await store.create({
        id: randomUUID(),
        workspaceId: ctx.viewerA.workspaceId,
        ownerId: ctx.viewerA.userId,
        platform: 'feishu',
        name: 'Viewer Channel',
        enabled: true,
        transport: 'feishu_ws',
        config: normalizeChannelConfig('feishu', {
          accessPolicy: 'allowlist',
          allowedSenders: ['ou_viewer_sender'],
        }),
        credentials: {
          appId: 'cli_viewer_test',
          appSecret: ['sec', 'viewer', 'test', '999999'].join('_'),
        },
        botIdentity: null,
        webhookSecretHash: null,
      });

      const simRes = await api.services.channelService.simulateMessage(
        { workspaceId: ctx.viewerA.workspaceId, ownerId: ctx.viewerA.userId },
        viewerChannel.id,
        { senderId: 'ou_viewer_sender', chatId: 'oc_viewer_dm', text: 'Create a platformer game' },
      );
      assert.equal(simRes.handled, false);
      assert.equal(simRes.ignoredReason, 'forbidden');

      // 3. Verify read-only workspace blocks even an owner via AMR effectiveWriteAccess
      const ownerChannel = await store.create({
        id: randomUUID(),
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'feishu',
        name: 'ReadOnly Workspace Owner Channel',
        enabled: false,
        transport: 'feishu_ws',
        config: normalizeChannelConfig('feishu', {
          accessPolicy: 'allowlist',
          allowedSenders: ['ou_owner_ro'],
        }),
        credentials: {
          appId: 'cli_owner_ro',
          appSecret: ['sec', 'owner', 'ro', '888888'].join('_'),
        },
        botIdentity: null,
        webhookSecretHash: null,
      });
      writeAccessMode = 'read_only';
      const roRes = await api.services.channelService.simulateMessage(
        { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId },
        ownerChannel.id,
        { senderId: 'ou_owner_ro', chatId: 'oc_owner_ro_dm', text: 'Create a platformer game' },
      );
      assert.equal(roRes.handled, false);
      assert.equal(roRes.ignoredReason, 'forbidden');
      assert.equal(runnerCalls, 0);

      // Clean up viewer/owner test channels so the next test spawns worker-channels with only its own channel enabled
      await store.delete({ workspaceId: ctx.viewerA.workspaceId, ownerId: ctx.viewerA.userId }, viewerChannel.id);
      await store.delete({ workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId }, ownerChannel.id);
    } finally {
      if (api) {
        await api.services.closeChannelsOdi();
        api.unregisterShelfBridge();
        await api.cloudTracking.shutdown({ timeoutMs: 500 });
      }
      await fakeAmr.close();
    }
  });

  it('real worker-channels subprocess executes direct turns via API turn-job consumer and owner DM via Odi + Fake AMR', async () => {
    const feishuSim = await createFeishuSimulator();
    const fakeAmr = await createFakeAmrBillingServer();
    fakeAmr.setScenario({
      scenario: 'B-1',
      workspaceId: ctx.ownerA.workspaceId,
      replyContent: 'Odi DM reply from worker-channels via Fake AMR!',
    });

    const cipher = new ChannelCredentialCipher({
      AUTH_MODE: 'oidc',
      ALLOW_INSECURE_DEV_AUTH: false,
      NODE_ENV: 'production',
      APP_DEPLOYMENT_MODE: 'cloud',
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
    });
    const store = createPgChannelStore(ctx.dbHandle.db, cipher);
    const createdChannel = await store.create({
      id: randomUUID(),
      workspaceId: ctx.ownerA.workspaceId,
      ownerId: ctx.ownerA.userId,
      platform: 'feishu',
      name: 'Looper Real Turn Feishu',
      enabled: true,
      transport: 'feishu_ws',
      config: normalizeChannelConfig('feishu', {
        domain: 'feishu',
        accessPolicy: 'allowlist',
        allowedSenders: ['ou_owner_real'],
        groupPolicy: 'mention',
      }),
      credentials: {
        appId: 'cli_looper_real',
        appSecret: ['sec', 'looper', 'real', '1234567890'].join('_'),
      },
      botIdentity: null,
      webhookSecretHash: null,
    });
    assert.ok(createdChannel.id);

    const executedDirectPrompts: string[] = [];
    const config = buildTestConfig(ctx.env, {
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
      AMR_API_INTERNAL_URL: fakeAmr.baseUrl,
      OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
    });

    let api: ReturnType<typeof createApiApp> | null = null;
    let worker: ReplicaProcessHandle | null = null;
    try {
      api = createApiApp({
        config,
        db: ctx.dbHandle.db,
        checkDbHealth: ctx.dbHandle.checkHealth,
        checkStorageHealth: async () => true,
        storage: STUB_STORAGE,
        queues: {} as never,
        authStore: ctx.authStore,
        authCache: new InMemoryAuthCache(),
        amrIdentity: {
          isOneTapConfigured: () => false,
          verifyAndEnrichAuthContext: async (_store: unknown, auth: unknown) => auth,
          lookupIdentity: async () => ({
            kind: 'ok',
            data: {
              user: { id: 'app-user-a-owner', oidcSub: 'oidc:app-user-a-owner', email: 'owner-a@opendesign.test' },
              workspace: {
                id: 'ext-ws-a',
                name: 'Workspace Alpha',
                role: 'owner',
                effectiveWriteAccess: 'writable',
              },
            },
          }),
        } as never,
        eventBus: ctx.eventBus,
        channelRedis: ctx.redis,
        channelFetch: nodeHttpFetch,
        channelTurnJobPollMs: 40,
        channelRunner: {
          runTurn: async (_owner, input) => {
            executedDirectPrompts.push(input.text);
            return {
              chatId: 'sa-real-worker-turn-1',
              state: 'idle',
              assistantText: 'Direct turn completed by API consumer!',
              artifacts: [],
              approvals: [],
            };
          },
          stopTurn: async () => {},
          answerApproval: async (_o, chatId) => ({
            chatId,
            state: 'idle',
            assistantText: 'Approved',
            artifacts: [],
            approvals: [],
          }),
          getChat: async () => null,
        },
        disableWelcomeBootstrap: true,
      });
      worker = ctx.env.spawnReplica({
        name: 'worker-looper-real',
        scriptPath: WORKER_CHANNELS_SCRIPT,
        env: {
          NODE_ENV: 'production',
          PORT: '0',
          WORKER_ROLE: 'channels',
          AUTH_MODE: 'oidc',
          DATABASE_URL: ctx.env.databaseUrl,
          REDIS_URL: ctx.env.redisUrl,
          CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
          AMR_API_INTERNAL_URL: fakeAmr.baseUrl,
          OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
          CHANNELS_WORKER_INSTANCE_ID: 'worker-looper-real',
          CHANNELS_RECONCILE_INTERVAL_MS: '300',
          CHANNELS_LEASE_TTL_MS: '5000',
          CHANNELS_LEASE_RENEW_MS: '1500',
          CHANNELS_CALLBACK_POLL_MS: '100',
          CHANNELS_PLATFORM_API_OVERRIDES: JSON.stringify({
            [FEISHU_OPEN_ORIGIN]: feishuSim.httpBaseUrl,
          }),
        },
      });

      await worker.waitForEvent((e) => e.event === 'worker_channels_ready', 15_000);
      await feishuSim.waitForWsConnection(10_000);

      // Flow A: Group @mention message -> worker-channels -> Redis og:turnjob:* -> API consumer -> callback -> Feishu
      const groupPush = feishuSim.pushMessageEvent({
        chatId: 'oc_real_group_1',
        senderOpenId: 'ou_owner_real',
        text: 'Build a neon arcade racer',
        chatType: 'group',
        mentionBot: true,
      });
      await feishuSim.waitForAck(groupPush.seqId, 10_000);

      await waitUntil(
        () => feishuSim.getApiCalls().some((call) => JSON.stringify(call.body).includes('Direct turn completed by API consumer!')),
        15_000,
        150,
        'direct turn final reply delivered to Feishu simulator',
      );
      assert.ok(
        executedDirectPrompts.some((p) => p.includes('Build a neon arcade racer')),
        `Expected API consumer to execute direct prompt, saw: ${JSON.stringify(executedDirectPrompts)}`,
      );

      // Flow B: Owner DM -> worker-channels PG-backed Odi -> Fake AMR Gateway -> Feishu
      const dmPush = feishuSim.pushMessageEvent({
        chatId: 'oc_real_owner_dm_1',
        senderOpenId: 'ou_owner_real',
        text: 'Hey Odi, summarize my workspace status',
        chatType: 'p2p',
      });
      await feishuSim.waitForAck(dmPush.seqId, 10_000);

      await waitUntil(
        () => feishuSim.getApiCalls().some((call) => JSON.stringify(call.body).includes('Odi DM reply from worker-channels via Fake AMR!')),
        15_000,
        150,
        'Odi DM final reply delivered to Feishu simulator',
      );
      assert.equal(fakeAmr.getState().headerViolations.length, 0);
    } finally {
      if (worker) {
        await worker.sendSigterm(10_000).catch(() => worker!.kill());
      }
      if (api) {
        await api.services.closeChannelsOdi();
        api.unregisterShelfBridge();
        await api.cloudTracking.shutdown({ timeoutMs: 500 });
      }
      await feishuSim.close();
      await fakeAmr.close();
    }
  });
});

describe('OPEND-8148 Feishu Cloud Media, Async Odi & Inbound Attachments E2E (real PG + Redis)', () => {
  let env: DualReplicaEnv;
  let dbHandle: ReturnType<typeof createDbHandle>;
  let redis: ReturnType<typeof createRedisClient>;
  let ownerA: { userId: string; workspaceId: string };

  before(async () => {
    env = await startDualReplicaEnv();
    await runMigrations({ connectionString: env.databaseUrl });
    dbHandle = createDbHandle({ connectionString: env.databaseUrl, max: 6 });
    redis = createRedisClient(env.redisUrl, 'command');
    const authStore = createPgAuthStore(dbHandle.db);
    const projected = await authStore.projectAmrUserAndWorkspace({
      appUserId: 'app-user-feishu-media',
      oidcSub: 'oidc:app-user-feishu-media',
      email: 'feishu-media@opendesign.test',
      displayName: 'Media Owner',
      externalWorkspaceId: 'ext-ws-feishu-media',
      workspaceName: 'Workspace Media',
      role: 'owner',
    });
    ownerA = { userId: projected.user.id, workspaceId: projected.workspace.id };
  });

  after(async () => {
    await redis?.quit().catch((err) => {
      // fail-open: ignore quit error during E2E teardown
      void err;
    });
    await dbHandle?.close().catch((err) => {
      // fail-open: ignore pool close error during E2E teardown
      void err;
    });
    await env?.teardown();
    if (env) {
      const remaining = (await listOp8148CnContainers()).filter(
        (name) => name === env.pgContainerName || name === env.redisContainerName,
      );
      assert.deepEqual(remaining, [], `Expected zero lingering containers for ${env.id}`);
    }
  });

  it('round-trips PNG bytes via real Redis callback to Feishu /open-apis/im/v1/images + Card 2.0 image_key, runs async Odi past syncTimeoutMs, and forwards inbound attachments', async () => {
    const feishuSim = await createFeishuSimulator();
    const cipher = new ChannelCredentialCipher({
      AUTH_MODE: 'oidc',
      ALLOW_INSECURE_DEV_AUTH: false,
      NODE_ENV: 'production',
      APP_DEPLOYMENT_MODE: 'cloud',
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
    });
    const store = createPgChannelStore(dbHandle.db, cipher);
    const channel = await store.create({
      id: randomUUID(),
      workspaceId: ownerA.workspaceId,
      ownerId: ownerA.userId,
      platform: 'feishu',
      name: 'Redis PNG & Async Odi Feishu',
      enabled: true,
      transport: 'feishu_ws',
      config: normalizeChannelConfig('feishu', {
        domain: 'feishu',
        accessPolicy: 'allowlist',
        allowedSenders: ['ou_media_owner'],
      }),
      credentials: {
        appId: 'cli_media_redis',
        appSecret: ['sec', 'media', 'redis', '1234567890'].join('_'),
      },
      botIdentity: null,
      webhookSecretHash: null,
    });

    const samplePng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const redisTurnJobs = createRedisCloudTurnJobPort(redis);
    const rewriteFeishuFetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return nodeHttpFetch(rawUrl.replace(FEISHU_OPEN_ORIGIN, feishuSim.httpBaseUrl), init);
    }) as typeof fetch;

    const capturedDirectAttachments: ChannelUploadedAttachment[][] = [];
    const bridge = createWorkerTurnJobBridge(redisTurnJobs, {
      syncTimeoutMs: 80,
      asyncTimeoutMs: 5_000,
      asyncPollIntervalMs: 25,
    });
    const consumer = redisTurnJobs.startConsumer!(
      createTurnJobConsumerHandler({
        turnJobs: redisTurnJobs,
        routerDeps: {
          store,
          coordinator: createLocalChannelCoordinator(),
          runner: bridge.runner,
          publicOrigin: 'https://cloud-e2e.example.test',
        },
        runner: {
          uploadAttachment: async (_owner, input) => ({
            id: 'att-redis-1',
            kind: 'image',
            title: input.filename,
            mimeType: input.mimeType,
            sizeBytes: input.bytes.byteLength,
          }),
          runTurn: async (_owner, input) => {
            capturedDirectAttachments.push(input.attachments ?? []);
            return {
              chatId: 'sa-media-1',
              state: 'idle',
              assistantText: 'Image ready',
              artifacts: [],
              approvals: [],
            };
          },
          stopTurn: async () => {},
          answerApproval: async (_o, chatId) => ({ chatId, state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
          getChat: async () => null,
        },
        sessions: {
          listSessions: async () => [],
          inspectSession: async () => null,
          searchSessions: async () => [],
          createAndRunSession: async () => {
            await new Promise((resolve) => setTimeout(resolve, 260));
            return {
              chatId: 'sa-async-redis-1',
              state: 'idle',
              assistantText: 'Async Redis Odi finished past syncTimeoutMs',
              artifacts: [],
              approvals: [],
            };
          },
          sendToSession: async () => ({ chatId: 'sa-async-redis-1', state: 'idle', assistantText: 'sent', artifacts: [], approvals: [] }),
          stopSession: async () => {},
          answerSessionApproval: async () => ({ chatId: 'sa-async-redis-1', state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
          renameSession: async () => true,
        },
      }),
      { pollIntervalMs: 25 },
    );

    try {
      // 1. Outbound PNG media round-trip through real Redis -> deliverChannelCallback -> Feishu /images + Card 2.0 image_key
      const deliveryId = `cb-png-${randomUUID()}`;
      await redisTurnJobs.enqueueCallback!({
        deliveryId,
        jobId: `job-png-${randomUUID()}`,
        channelId: channel.id,
        payload: {
          chatId: 'oc_media_png',
          title: 'OpenDesign · PNG Test',
          cardTone: 'done',
          text: 'Rendered PNG attached',
          media: [
            {
              kind: 'image',
              filename: 'pixel.png',
              mimeType: 'image/png',
              bytes: samplePng,
            },
          ],
        },
      });
      const claimedPng = (await redisTurnJobs.claimPendingCallbacks!(10)).find((c) => c.deliveryId === deliveryId);
      assert.ok(claimedPng, 'Expected PNG callback claimed from Redis');
      const pngMedia = (claimedPng.payload as { media: Array<{ bytes: Uint8Array }> }).media[0]!;
      assert.ok(pngMedia.bytes instanceof Uint8Array, 'Decoded Redis media bytes must be Uint8Array');
      assert.equal(pngMedia.bytes.byteLength, samplePng.byteLength);

      const pngOutcome = await deliverChannelCallback(claimedPng, {
        turnJobs: redisTurnJobs,
        store,
        workerId: 'worker-png-e2e',
        fetchImpl: rewriteFeishuFetch,
      });
      assert.equal(pngOutcome, 'delivered');

      const apiCalls = feishuSim.getApiCalls();
      const imageUploadCall = apiCalls.find((c) => c.path.includes('/open-apis/im/v1/images'));
      assert.ok(imageUploadCall, `Expected Feishu /open-apis/im/v1/images upload call, saw: ${apiCalls.map((c) => c.path).join(', ')}`);
      const rawUploadBody = typeof imageUploadCall.body === 'string'
        ? imageUploadCall.body
        : JSON.stringify(imageUploadCall.body);
      assert.ok(
        rawUploadBody.includes('pixel.png')
          && rawUploadBody.includes('image_type')
          && rawUploadBody.includes('PNG')
          && rawUploadBody.includes('IHDR'),
        `Expected multipart PNG upload body, got length=${rawUploadBody.length}`,
      );
      assert.ok(rawUploadBody.length > 200, 'Uploaded multipart PNG body must be non-empty');

      const cardMsgCall = apiCalls.find(
        (c) => c.path.includes('/open-apis/im/v1/messages') && JSON.stringify(c.body).includes('img_sim_'),
      );
      assert.ok(cardMsgCall, 'Expected Feishu Card 2.0 message to render uploaded img_key');

      // 2. Worker uploadAttachment + run_turn attachments pass-through over real Redis
      const uploaded = await bridge.runner.uploadAttachment!(
        { workspaceId: ownerA.workspaceId, ownerId: ownerA.userId },
        { filename: 'ref.png', mimeType: 'image/png', bytes: samplePng },
      );
      assert.equal(uploaded.sizeBytes, samplePng.byteLength);
      await bridge.runner.runTurn(
        { workspaceId: ownerA.workspaceId, ownerId: ownerA.userId },
        {
          channelId: channel.id,
          title: 'Attachment E2E',
          text: 'Use attached PNG',
          requestId: `req-att-${randomUUID()}`,
          attachments: [uploaded],
        },
      );
      await waitUntil(() => capturedDirectAttachments.length === 1, 5_000, 50, 'run_turn attachment received by consumer');
      assert.equal(capturedDirectAttachments[0]![0]?.id, 'att-redis-1');

      // 3. Real Redis startAsyncSession exceeds syncTimeoutMs=80ms and delivers Card 2.0 with /odi link
      const inboundCtx = {
        platform: 'feishu' as const,
        chatId: 'oc_async_odi_redis',
        threadKey: 'oc_async_odi_redis',
        senderId: 'ou_media_owner',
        chatType: 'dm' as const,
        durableCallbackHandled: false,
      };
      const started = await runWithChannelInboundContext(inboundCtx, () =>
        bridge.sessions.startAsyncSession!(
          { workspaceId: ownerA.workspaceId, ownerId: ownerA.userId },
          {
            channelId: channel.id,
            title: 'Long Async Redis Odi',
            text: 'Run slow creative job',
            requestId: `req-async-${randomUUID()}`,
          },
          async () => {},
        ),
      );
      assert.equal(started.state, 'running');
      assert.equal(inboundCtx.durableCallbackHandled, true);

      await waitUntil(
        async () => {
          const pending = await redisTurnJobs.claimPendingCallbacks!(10);
          for (const cb of pending) {
            if (JSON.stringify(cb.payload).includes('Async Redis Odi finished past syncTimeoutMs')) {
              await deliverChannelCallback(cb, {
                turnJobs: redisTurnJobs,
                store,
                workerId: 'worker-png-e2e',
                fetchImpl: rewriteFeishuFetch,
              });
              return true;
            }
          }
          return false;
        },
        10_000,
        60,
        'async Odi callback delivered from real Redis',
      );
      const odiCard = feishuSim.getApiCalls().find((c) => JSON.stringify(c.body).includes('https://cloud-e2e.example.test/odi'));
      assert.ok(odiCard, 'Expected delivered Feishu card to include https://cloud-e2e.example.test/odi');
    } finally {
      await consumer.stop();
      await store.delete({ workspaceId: ownerA.workspaceId, ownerId: ownerA.userId }, channel.id);
      await feishuSim.close();
    }
  });
});
