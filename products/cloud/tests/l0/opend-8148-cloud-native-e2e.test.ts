import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';

import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import { InMemoryAuthCache } from '../../src/auth/store.ts';
import { clearFeishuTokenCache } from '../../src/channels/adapters/feishu.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import {
  DEFAULT_CHANNEL_ATTACHMENT_TIMEOUT_MS,
  downloadInboundAttachment,
} from '../../src/channels/attachment-downloader.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import {
  buildChannelCredentialAad,
  CHANNEL_CREDENTIAL_AAD_DOMAIN,
  ChannelCredentialCipher,
  reencryptChannelCredentials,
} from '../../src/channels/crypto.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createPgChannelStore } from '../../src/channels/stores/pg-store.ts';
import { createRedisChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type {
  ChannelCollaborationPort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { createApiApp } from '../../src/entrypoints/api.ts';
import {
  createDiscordSimulator,
  createFeishuSimulator,
  createSlackSimulator,
  nodeHttpFetch,
} from '../harness/channel-simulator.ts';
import {
  apiPath,
  buildTestConfig,
  KEK_V1,
  KEK_V2,
  setupCloudE2eContext,
  STUB_STORAGE,
  teardownCloudE2eContext,
  TEST_APP_ORIGIN,
  waitUntil,
  type CloudE2eContext,
} from '../harness/opend-8148-e2e-helpers.ts';
import { createMockDnsLookup, createSsrfOomFixture } from '../harness/ssrf-oom-fixture.ts';

const HEALTH_READY_PATH = apiPath('api', 'health', 'ready');
const SLACK_POST_MESSAGE_PATH = apiPath('api', 'chat.postMessage');
const CLOUD_CHANNELS_PATH = `${CLOUD_API_PREFIX}/channels`;
const LEGACY_CHANNELS_PATH = `${LEGACY_API_PREFIX}/channels`;
const CLOUD_PA_PATH = `${CLOUD_API_PREFIX}/personal-agent`;
const LEGACY_PA_PATH = `${LEGACY_API_PREFIX}/personal-agent`;

function makeCloudCipher(overrides: Record<string, unknown> = {}) {
  return new ChannelCredentialCipher({
    AUTH_MODE: 'oidc',
    ALLOW_INSECURE_DEV_AUTH: false,
    NODE_ENV: 'production',
    APP_DEPLOYMENT_MODE: 'cloud',
    CHANNEL_CREDENTIAL_ENCRYPTION_KEY: `v1:${KEK_V1}`,
    ...overrides,
  } as ConstructorParameters<typeof ChannelCredentialCipher>[0]);
}

describe('OPEND-8148 Stage 3A (Part 1): Pure-Cloud API, KEK, Router, SSRF & Tri-Platform WS Suite', () => {
  let ctx: CloudE2eContext;

  before(async () => {
    ctx = await setupCloudE2eContext();
  });

  after(async () => {
    await teardownCloudE2eContext(ctx);
  });

  // =========================================================================
  // Group A: api.ts Pure-Cloud Mounting, Fail-Closed KEK & /api/health/ready
  // =========================================================================
  describe('Group A: api.ts Pure-Cloud Mounting, Fail-Closed KEK Isolation & readiness', () => {
    it('keeps API alive when KEK is missing while fail-closing channel routes with 503 CHANNEL_ENCRYPTION_UNAVAILABLE', async () => {
      const config = buildTestConfig(ctx.env, {
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: undefined,
        CHANNEL_CREDENTIAL_ENCRYPTION_KEYS: undefined,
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
        const readyRes = await app.request(HEALTH_READY_PATH);
        assert.equal(readyRes.status, 200);
        const readyBody = (await readyRes.json()) as Record<string, unknown>;
        assert.equal(readyBody.ok, true);
        const channelsHealth = readyBody.channels as Record<string, unknown>;
        assert.equal(channelsHealth.encryption, 'unconfigured');
        assert.equal(channelsHealth.status, 'degraded');
        assert.equal(channelsHealth.coordinator, 'redis');
        assert.equal(channelsHealth.gateway, 'worker_managed');

        for (const prefix of [CLOUD_CHANNELS_PATH, LEGACY_CHANNELS_PATH]) {
          const listRes = await app.request(prefix, {
            headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
          });
          assert.equal(listRes.status, 503, `${prefix} GET should fail closed with 503`);
          const listErr = (await listRes.json()) as { code?: string };
          assert.equal(listErr.code, 'CHANNEL_ENCRYPTION_UNAVAILABLE');

          const createRes = await app.request(prefix, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ctx.ownerA.pat}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              platform: 'feishu',
              name: 'Should Fail Closed',
              credentials: {
                appId: 'cli_fail',
                appSecret: ['sec', 'fail', '1234567890'].join('_'),
              },
            }),
          });
          assert.equal(createRes.status, 503, `${prefix} POST should fail closed with 503`);
          const createErr = (await createRes.json()) as { code?: string };
          assert.equal(createErr.code, 'CHANNEL_ENCRYPTION_UNAVAILABLE');
        }
      } finally {
        unregisterShelfBridge();
        await cloudTracking.shutdown({ timeoutMs: 500 });
      }
    });

    it('mounts channels & personal-agent aliases, enforces 401/403/404/masking, blocks non-cloud platforms, and starts zero gateways in API', async () => {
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
        const readyRes = await app.request(HEALTH_READY_PATH);
        assert.equal(readyRes.status, 200);
        const readyBody = (await readyRes.json()) as {
          ok: boolean;
          channels: { status: string; encryption: string; coordinator: string; gateway: string };
        };
        assert.equal(readyBody.ok, true);
        assert.deepEqual(readyBody.channels, {
          status: 'ready',
          encryption: 'ready',
          coordinator: 'redis',
          gateway: 'worker_managed',
        });

        for (const pathUrl of [
          CLOUD_CHANNELS_PATH,
          LEGACY_CHANNELS_PATH,
          CLOUD_PA_PATH,
          LEGACY_PA_PATH,
        ]) {
          const res = await app.request(pathUrl);
          assert.equal(res.status, 401, `${pathUrl} must reject unauthenticated requests`);
        }

        const viewerChannelRes = await app.request(CLOUD_CHANNELS_PATH, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ctx.viewerA.pat}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            platform: 'feishu',
            name: 'Viewer Denied',
            credentials: {
              appId: 'cli_viewer',
              appSecret: ['sec', 'viewer', 'secret', '9999'].join('_'),
            },
          }),
        });
        assert.equal(viewerChannelRes.status, 403);

        const viewerPaRes = await app.request(`${CLOUD_PA_PATH}/profile`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${ctx.viewerA.pat}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ name: 'Hijack' }),
        });
        assert.equal(viewerPaRes.status, 403);

        for (const blockedPlatform of ['wechat', 'qq']) {
          const blockedRes = await app.request(CLOUD_CHANNELS_PATH, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ctx.ownerA.pat}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              platform: blockedPlatform,
              name: `Blocked ${blockedPlatform}`,
              credentials: {
                appId: 'id_1',
                appSecret: ['secret', '1234567890'].join('_'),
              },
            }),
          });
          assert.equal(blockedRes.status, 400);
          const errBody = (await blockedRes.json()) as { code?: string };
          assert.equal(errBody.code, 'INVALID_ARGUMENT');
        }

        const rawSecret = ['super', 'secret', 'feishu', 'plaintext', '99887766'].join('-');
        const createRes = await app.request(CLOUD_CHANNELS_PATH, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${ctx.ownerA.pat}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            platform: 'feishu',
            name: 'Alpha Feishu Bot',
            credentials: { appId: 'cli_alpha_001', appSecret: rawSecret },
          }),
        });
        assert.equal(createRes.status, 201);
        const createText = await createRes.text();
        assert.equal(createText.includes(rawSecret), false, 'Plaintext appSecret must never appear in response');
        const created = JSON.parse(createText) as {
          channel: { id: string; credentials: { hints: Record<string, string> } };
        };
        assert.ok(created.channel.id);
        assert.equal(created.channel.credentials.hints.appId, 'cli_alpha_001');
        assert.ok(created.channel.credentials.hints.appSecret?.endsWith('7766'));

        const motionListRes = await app.request(LEGACY_CHANNELS_PATH, {
          headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
        });
        assert.equal(motionListRes.status, 200);
        const motionListText = await motionListRes.text();
        assert.equal(motionListText.includes(rawSecret), false);
        assert.equal(motionListText.includes(created.channel.id), true);

        const crossTenantRes = await app.request(`${CLOUD_CHANNELS_PATH}/${created.channel.id}`, {
          headers: { Authorization: `Bearer ${ctx.ownerB.pat}` },
        });
        assert.equal(crossTenantRes.status, 404);

        const paStateRes = await app.request(LEGACY_PA_PATH, {
          headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
        });
        assert.equal(paStateRes.status, 200);
        const paCloudRes = await app.request(CLOUD_PA_PATH, {
          headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
        });
        assert.equal(paCloudRes.status, 200);

        const leaseKeys = await ctx.redis.keys('og:channel:lease:*');
        assert.deepEqual(leaseKeys, [], 'API process must never start channel long-connection gateways or hold leases');

        const delRes = await app.request(`${CLOUD_CHANNELS_PATH}/${created.channel.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${ctx.ownerA.pat}` },
        });
        assert.equal(delRes.status, 200);
      } finally {
        unregisterShelfBridge();
        await cloudTracking.shutdown({ timeoutMs: 500 });
      }
    });
  });

  // =========================================================================
  // Group B: Multi-Version KEK v1 -> v2 Rotation & Fail-Closed Guards
  // =========================================================================
  describe('Group B: Multi-Version KEK v1 -> v2 Rotation & Fail-Closed', () => {
    it('rotates v1 -> v2 with fixed AAD domain "1", reencrypts PG rows, rejects retired v1 with 503 KEY_VERSION_UNAVAILABLE, and blocks dev/short-key fallback', async () => {
      assert.equal(CHANNEL_CREDENTIAL_AAD_DOMAIN, '1');
      assert.deepEqual(
        buildChannelCredentialAad(ctx.ownerA.workspaceId, ctx.ownerA.userId, 'ch_aad_check'),
        ['channel', '1', ctx.ownerA.workspaceId, ctx.ownerA.userId, 'ch_aad_check'],
      );

      const shortCipher = new ChannelCredentialCipher({
        AUTH_MODE: 'dev',
        ALLOW_INSECURE_DEV_AUTH: true,
        NODE_ENV: 'development',
        APP_DEPLOYMENT_MODE: 'cloud',
        CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'too-short-secret',
      });
      assert.equal(shortCipher.hasActiveKey(), false);
      assert.throws(
        () => shortCipher.getActiveKeyVersion(),
        (err: unknown) => isCloudError(err) && err.status === 503 && err.code === 'CHANNEL_ENCRYPTION_UNAVAILABLE',
      );

      const cipherV1 = makeCloudCipher();
      assert.equal(cipherV1.getActiveKeyVersion(), 1);
      const storeV1 = createPgChannelStore(ctx.dbHandle.db, cipherV1);
      const rotatedSecret = ['secret', 'rotate', 'alpha', '1234'].join('_');

      const chMigrated = await storeV1.create({
        id: randomUUID(),
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'feishu',
        name: 'Rotate Me',
        enabled: true,
        transport: 'feishu_ws',
        config: normalizeChannelConfig('feishu', { domain: 'feishu' }),
        credentials: { appId: 'cli_rot_1', appSecret: rotatedSecret },
        botIdentity: null,
        webhookSecretHash: null,
      });
      const chUnmigrated = await storeV1.create({
        id: randomUUID(),
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'discord',
        name: 'Leave On V1',
        enabled: true,
        transport: 'discord_gateway',
        config: normalizeChannelConfig('discord', {}),
        credentials: { botToken: ['discord', 'bot', 'token', 'v1', '9876'].join('_') },
        botIdentity: null,
        webhookSecretHash: null,
      });
      try {
        assert.equal(chMigrated.credentialsKeyVersion, 1);

        assert.throws(
          () =>
            cipherV1.open(
              { workspaceId: ctx.ownerB.workspaceId, ownerId: ctx.ownerA.userId, channelId: chMigrated.id },
              { keyVersion: chMigrated.credentialsKeyVersion, encrypted: chMigrated.credentialsEncrypted },
            ),
          (err: unknown) => isCloudError(err) && err.status === 503,
        );

        const cipherDual = makeCloudCipher({
          CHANNEL_CREDENTIAL_ENCRYPTION_KEY: undefined,
          CHANNEL_CREDENTIAL_ENCRYPTION_KEYS: `v1:${KEK_V1},v2:${KEK_V2}`,
          CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION: 2,
        });
        assert.equal(cipherDual.getActiveKeyVersion(), 2);

        const aadCtx = { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId, channelId: chMigrated.id };
        const reenc = reencryptChannelCredentials(cipherDual, aadCtx, {
          keyVersion: chMigrated.credentialsKeyVersion,
          encrypted: chMigrated.credentialsEncrypted,
        });
        assert.equal(reenc.reencrypted, true);
        assert.equal(reenc.keyVersion, 2);
        assert.ok(reenc.encrypted.startsWith('v2:'));

        const reencAgain = reencryptChannelCredentials(cipherDual, aadCtx, {
          keyVersion: reenc.keyVersion,
          encrypted: reenc.encrypted,
        });
        assert.equal(reencAgain.reencrypted, false);

        await ctx.dbHandle.db.execute(
          sql`UPDATE channels SET credentials_key_version = ${reenc.keyVersion}, credentials_encrypted = ${reenc.encrypted} WHERE id = ${chMigrated.id}`,
        );

        const cipherV2Only = makeCloudCipher({
          CHANNEL_CREDENTIAL_ENCRYPTION_KEY: undefined,
          CHANNEL_CREDENTIAL_ENCRYPTION_KEYS: `v2:${KEK_V2}`,
        });
        assert.equal(cipherV2Only.getActiveKeyVersion(), 2);
        const storeV2 = createPgChannelStore(ctx.dbHandle.db, cipherV2Only);

        const openedMigrated = await storeV2.getByOwner(
          { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId },
          chMigrated.id,
        );
        assert.equal(openedMigrated?.credentials.appSecret, rotatedSecret);

        await assert.rejects(
          () => storeV2.getByOwner({ workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId }, chUnmigrated.id),
          (err: unknown) => isCloudError(err) && err.status === 503 && err.code === 'KEY_VERSION_UNAVAILABLE',
        );
      } finally {
        await ctx.dbHandle.db.execute(sql`DELETE FROM channels WHERE id IN (${chMigrated.id}, ${chUnmigrated.id})`);
      }
    });
  });

  // =========================================================================
  // Group C: Pairing Race, Group @Bot RBAC, /invite & /deploy Approval +
  //          Idempotency, Bot Self-Echo, Cross-Replica Revoke Abort
  // =========================================================================
  describe('Group C: Pairing Race, Group RBAC, /invite & /deploy Approval + Idempotency, Self-Echo & Revoke Abort', () => {
    it('enforces mandatory DM pairing, 10-way concurrent PG claimPairing race (1 winner), group @Bot RBAC, owner-only /invite & /deploy (publish+stop approvals + button dedup), bot self-echo drop, and cross-replica revoke abort', async () => {
      const store = createPgChannelStore(ctx.dbHandle.db, makeCloudCipher());
      const coordA = createRedisChannelCoordinator(ctx.redis, ctx.eventBus, 'replica-c-a');
      const coordB = createRedisChannelCoordinator(ctx.redis, ctx.eventBus, 'replica-c-b');

      const channel = await store.create({
        id: randomUUID(),
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'feishu',
        name: 'Router Test Feishu',
        enabled: true,
        transport: 'feishu_ws',
        config: normalizeChannelConfig('feishu', {
          domain: 'feishu',
          accessPolicy: 'pairing',
          allowedSenders: [],
          collaboratorSenders: [],
          groupRequireMention: true,
          allowWebDeploy: true,
          requireDeployApproval: true,
        }),
        credentials: {
          appId: 'cli_router_c',
          appSecret: ['secret', 'router', 'c', '1234567890'].join('_'),
        },
        botIdentity: { botId: 'ou_bot_self_id', botName: 'Odi Bot' },
        webhookSecretHash: null,
      });

      const sentReplies: OutboundChannelMessage[] = [];
      let runnerCalls = 0;
      let abortedTurnCount = 0;
      let turnStartedResolve: (() => void) | null = null;
      const turnStarted = new Promise<void>((resolve) => {
        turnStartedResolve = resolve;
      });
      let turnAbortedResolve: (() => void) | null = null;
      const turnAborted = new Promise<void>((resolve) => {
        turnAbortedResolve = resolve;
      });

      const approvalCalls: Array<{ action: 'deploy' | 'unpublish'; project: string; mode: string }> = [];
      const publicationChanges: Array<{ projectId: string; action: 'publish' | 'stop' }> = [];

      const { channelDeploy: deployPort } = createCloudChannelAdapters({
        cloudBridgeEnabled: false,
        loadBridge: async () => {
          throw new Error('Bridge not used in deploy test');
        },
        resolveChannelSession: () => undefined,
        resolveTrackingActor: async () => undefined,
        authStore: ctx.authStore,
        authMode: 'oidc',
        assets: {
          openAssetVersionFile: async () => {
            throw new Error('Asset open not used');
          },
        },
        appOrigin: TEST_APP_ORIGIN,
        publication: {
          async change(_actor, projectId, action) {
            publicationChanges.push({ projectId, action });
            return { publication: { status: action === 'publish' ? 'live' : 'stopped', url: 'https://live.test/p1' } };
          },
          async status() {
            return { active: { status: 'live', url: 'https://live.test/p1' } };
          },
        },
        publishApprovals: {
          async require(_origin, input) {
            approvalCalls.push({
              action: input.action,
              project: input.project,
              mode: input.parameters.mode ?? '',
            });
            return {
              approvalUrl: `${TEST_APP_ORIGIN}/approve/${input.action}/${input.project}`,
              message: `Please approve ${input.action} for ${input.project} in browser.`,
            };
          },
        },
      });

      const collaborationPort: ChannelCollaborationPort = {
        async getWorkspaceInviteInfo() {
          return {
            workspaceName: 'Workspace Alpha',
            consoleUrl: `${TEST_APP_ORIGIN}/team`,
          };
        },
      };

      const defaultArtifacts = [
        {
          id: 'art_game_deploy_1',
          kind: 'game-project',
          projectId: 'proj_game_deploy_1',
          title: 'Space Pong',
        },
      ];

      const runner: ChannelSuperAgentRunner = {
        async runTurn(_owner, input) {
          runnerCalls += 1;
          const chatId = input.chatId ?? `chat_${runnerCalls}`;
          if (input.text.includes('LONG_RUNNING_TURN')) {
            assert.ok(input.signal, 'Expected AbortSignal to be forwarded from router to runner.runTurn');
            turnStartedResolve?.();
            await new Promise<void>((resolve) => {
              if (input.signal!.aborted) {
                abortedTurnCount += 1;
                turnAbortedResolve?.();
                resolve();
                return;
              }
              input.signal!.addEventListener(
                'abort',
                () => {
                  abortedTurnCount += 1;
                  turnAbortedResolve?.();
                  resolve();
                },
                { once: true },
              );
            });
            return { chatId, state: 'cancelled', assistantText: '', artifacts: [], approvals: [] };
          }
          return {
            chatId,
            state: 'idle',
            assistantText: `Handled: ${input.text}`,
            artifacts: defaultArtifacts,
            approvals: [],
          };
        },
        async stopTurn() {},
        async answerApproval(_owner, chatId) {
          return { chatId, state: 'idle', assistantText: 'Approved', artifacts: [], approvals: [] };
        },
        async getChat(_owner, chatId) {
          return { chatId, state: 'idle', assistantText: '', artifacts: defaultArtifacts, approvals: [] };
        },
      };

      const fakeAdapter = {
        ...getChannelAdapter('feishu'),
        async sendMessage(_ch: DecryptedChannel, msg: OutboundChannelMessage) {
          sentReplies.push(msg);
          return { messageId: `msg_${sentReplies.length}` };
        },
      };

      const router = createChannelRouter({
        store,
        coordinator: coordA,
        runner,
        deploy: deployPort,
        collaboration: collaborationPort,
        publicOrigin: TEST_APP_ORIGIN,
      });

      const sendInbound = (
        target: DecryptedChannel,
        eventId: string,
        overrides: Partial<Parameters<typeof router.handleInbound>[1]>,
      ) =>
        router.handleInbound(
          target,
          {
            channelId: target.id,
            platform: 'feishu',
            eventId,
            chatId: 'oc_group_1',
            threadKey: 'oc_group_1',
            senderId: 'ou_owner_sender',
            chatType: 'group',
            isMentioned: true,
            text: '',
            ...overrides,
          },
          { adapter: fakeAdapter },
        );

      const unsubSync = await coordA.subscribeSync((msg) => {
        if (msg.channelId === channel.id && msg.action === 'revoke') {
          router.abortChannelTurns(msg.channelId);
        }
      });

      try {
        const dmUnpaired = await sendInbound(channel, 'evt_dm_unpaired_1', {
          chatId: 'oc_dm_1',
          threadKey: 'oc_dm_1',
          senderName: 'Alice Owner',
          chatType: 'dm',
          text: 'hello odi',
        });
        assert.equal(dmUnpaired.handled, false);
        assert.equal(dmUnpaired.ignoredReason, 'pairing_required');
        assert.equal(runnerCalls, 0);

        const racePairing = await store.createPairing({
          channelId: channel.id,
          kind: 'collaborator_invite',
          code: 'RACE1234',
          role: 'collaborator',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        assert.ok(store.claimPairing, 'PG channel store must implement atomic claimPairing');
        const raceResults = await Promise.all(
          Array.from({ length: 10 }, () => store.claimPairing!(channel.id, racePairing.id)),
        );
        assert.equal(raceResults.filter((r) => r !== null).length, 1, 'Strictly 1 of 10 concurrent claims must win');

        const expiredPairing = await store.createPairing({
          channelId: channel.id,
          kind: 'collaborator_invite',
          code: 'EXPD9999',
          role: 'collaborator',
          expiresAt: new Date(Date.now() - 10_000).toISOString(),
        });
        assert.equal(await store.claimPairing!(channel.id, expiredPairing.id), null);

        const ownerPending = await store.findPendingPairingBySender(channel.id, 'ou_owner_sender');
        assert.ok(ownerPending, 'Expected pending pairing request created by first DM');
        assert.ok(await store.claimPairing!(channel.id, ownerPending!.id));
        await store.update(
          { workspaceId: ctx.ownerA.workspaceId, ownerId: ctx.ownerA.userId },
          channel.id,
          { config: { ...channel.config, allowedSenders: ['ou_owner_sender'] } },
        );

        const collabCode = 'CLAB2222';
        await store.createPairing({
          channelId: channel.id,
          kind: 'collaborator_invite',
          code: collabCode,
          role: 'collaborator',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
        let activeChannel = (await store.getByIdPublic(channel.id))!;
        const joinRes = await sendInbound(activeChannel, 'evt_bob_join', {
          chatId: 'oc_dm_bob',
          threadKey: 'oc_dm_bob',
          senderId: 'ou_collab_sender',
          senderName: 'Bob Collab',
          chatType: 'dm',
          text: `/join ${collabCode}`,
        });
        assert.equal(joinRes.handled, true);
        activeChannel = (await store.getByIdPublic(channel.id))!;
        assert.equal(activeChannel.config.allowedSenders.includes('ou_collab_sender'), true);
        assert.equal((activeChannel.config.collaboratorSenders ?? []).includes('ou_collab_sender'), true);

        const echoRes = await sendInbound(activeChannel, 'evt_bot_echo_1', {
          senderId: 'ou_bot_self_id',
          text: 'echo from myself',
        });
        assert.equal(echoRes.handled, false);
        assert.equal(echoRes.ignoredReason, 'bot_echo');

        const notMentionedRes = await sendInbound(activeChannel, 'evt_group_nomention', {
          isMentioned: false,
          text: 'chatting among humans',
        });
        assert.equal(notMentionedRes.handled, false);
        assert.equal(notMentionedRes.ignoredReason, 'mention_required');

        const mentionedRes = await sendInbound(activeChannel, 'evt_group_mentioned', {
          text: 'build a pixel pong game',
        });
        assert.equal(mentionedRes.handled, true);
        assert.equal(runnerCalls, 1);

        for (const cmd of ['/invite', '/deploy publish', '/deploy stop']) {
          const beforeLen = sentReplies.length;
          const collabRes = await sendInbound(activeChannel, `evt_collab_${cmd}`, {
            senderId: 'ou_collab_sender',
            text: cmd,
          });
          assert.equal(collabRes.ignoredReason, 'forbidden');
          assert.match(sentReplies[beforeLen]!.text, /owner/i);
        }
        assert.equal(approvalCalls.length, 0);
        assert.equal(publicationChanges.length, 0);

        const inviteBefore = sentReplies.length;
        await sendInbound(activeChannel, 'evt_owner_invite', { text: '/invite' });
        assert.match(sentReplies[inviteBefore]!.text, /\/join\s+[A-Z0-9]{8}/);
        assert.match(sentReplies[inviteBefore]!.text, /Workspace Alpha/);

        await sendInbound(activeChannel, 'evt_owner_deploy_publish', { text: '/deploy publish' });
        await sendInbound(activeChannel, 'evt_owner_deploy_stop', { text: '/deploy stop' });
        assert.equal(approvalCalls.length, 2);
        assert.equal(approvalCalls[0]!.action, 'deploy');
        assert.equal(approvalCalls[1]!.action, 'unpublish');
        assert.equal(publicationChanges.length, 0);

        const approvalsBeforeBtn = approvalCalls.length;
        await sendInbound(activeChannel, 'evt_btn_deploy_1', {
          text: '/deploy publish',
          interactionAction: { kind: 'deploy', targetId: 'publish' },
        });
        const dupBtnRes = await sendInbound(activeChannel, 'evt_btn_deploy_2', {
          text: '/deploy publish',
          interactionAction: { kind: 'deploy', targetId: 'publish' },
        });
        assert.equal(approvalCalls.length, approvalsBeforeBtn + 1);
        assert.match(dupBtnRes.replies[0]?.text ?? '', /already been submitted|无需重复/i);

        const longTurnPromise = sendInbound(activeChannel, 'evt_long_running_turn', {
          chatId: 'oc_dm_1',
          threadKey: 'oc_dm_1',
          chatType: 'dm',
          text: 'LONG_RUNNING_TURN',
        });
        await turnStarted;
        await coordB.publishSync({ channelId: channel.id, action: 'revoke' });
        await Promise.race([
          turnAborted,
          new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for cross-replica revoke abort')), 5_000)),
        ]);
        await longTurnPromise;
        assert.equal(abortedTurnCount, 1);
      } finally {
        await unsubSync();
        await ctx.dbHandle.db.execute(sql`DELETE FROM channels WHERE id = ${channel.id}`);
      }
    });
  });

  // =========================================================================
  // Group D: SSRF, 302 Redirect, DNS Rebinding, 20MB -> 15MB Cutoff & Timeout
  // =========================================================================
  describe('Group D: SSRF, 302 Redirect, DNS Rebinding, 20MB Chunked 15MB Cutoff & 15s Timeout', () => {
    it('blocks private/loopback/IMDS/CGNAT/IPv6/302/DNS-rebinding, truncates 20MB stream at 15MB, and enforces timeout', async () => {
      assert.equal(DEFAULT_CHANNEL_ATTACHMENT_TIMEOUT_MS, 15_000);
      const fixture = await createSsrfOomFixture({
        oomTotalBytes: 20 * 1024 * 1024,
        slowDripDurationMs: 30_000,
        slowDripIntervalMs: 100,
      });
      const rewriteToFixture = (origin: string): typeof fetch => (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return nodeHttpFetch(url.replace(origin, fixture.baseUrl), init);
      };

      try {
        await assert.rejects(
          () => downloadInboundAttachment(`http://127.0.0.1:${fixture.port}/internal/secret`),
          /HTTPS/i,
        );
        const blockedUrls = [
          `https://127.0.0.1:${fixture.port}/internal/secret`,
          'https://169.254.169.254/latest/meta-data/',
          'https://10.0.0.1/internal',
          'https://172.16.0.1/internal',
          'https://192.168.1.1/internal',
          'https://[::1]/internal',
          'https://100.64.0.1/cgnat',
        ];
        for (const target of blockedUrls) {
          await assert.rejects(
            () => downloadInboundAttachment(target),
            /SSRF|private|loopback|blocked|host|IP/i,
            `Expected SSRF block for ${target}`,
          );
        }

        const redirectDns = createMockDnsLookup({ 'public-cdn.test': ['93.184.216.34'] });
        const routedRedirectFetch = rewriteToFixture('https://public-cdn.test');
        const isRedirectOrSsrfRejection = (err: unknown): boolean => {
          const e = err as { message?: string; cause?: { message?: string } };
          const combined = `${e?.message ?? ''} ${e?.cause?.message ?? ''}`;
          return /SSRF|private|loopback|blocked|redirect|HTTPS/i.test(combined);
        };
        for (const redirectPath of ['loopback', 'metadata']) {
          await assert.rejects(
            () =>
              downloadInboundAttachment(`https://public-cdn.test/redirect/${redirectPath}`, {
                dnsLookup: redirectDns.lookupAll,
                allowUnpinnedFetch: true,
                fetchImpl: routedRedirectFetch,
              }),
            isRedirectOrSsrfRejection,
          );
        }

        const rebindDns = createMockDnsLookup({
          'rebind.evil.test': ['93.184.216.34', '127.0.0.1'],
        });
        await assert.rejects(
          () =>
            downloadInboundAttachment('https://rebind.evil.test/internal/secret', {
              dnsLookup: rebindDns.lookupAll,
              allowUnpinnedFetch: true,
              fetchImpl: rewriteToFixture('https://rebind.evil.test'),
            }),
          /SSRF|private|loopback|blocked/i,
        );
        assert.equal(fixture.getState().internalHits, 0, 'Internal secret endpoint must have 0 hits across all SSRF tests');

        const publicDns = createMockDnsLookup({ 'files.cdn.test': ['93.184.216.34'] });
        const publicFetch = rewriteToFixture('https://files.cdn.test');
        await assert.rejects(
          () =>
            downloadInboundAttachment('https://files.cdn.test/stream/oom-20mb', {
              dnsLookup: publicDns.lookupAll,
              allowUnpinnedFetch: true,
              fetchImpl: publicFetch,
              maxBytes: 15 * 1024 * 1024,
            }),
          /exceeds|too large|15|size/i,
        );
        await waitUntil(() => fixture.getState().oomSessions.length > 0, 3_000, 50, 'oom session recorded');
        const oomSession = fixture.getState().oomSessions[0]!;
        assert.equal(oomSession.completed, false, '20MB stream must be aborted before completion');
        assert.ok(oomSession.bytesSent < 20 * 1024 * 1024, `Expected cutoff below 20MB, sent ${oomSession.bytesSent}`);

        const startedAt = Date.now();
        await assert.rejects(
          () =>
            downloadInboundAttachment('https://files.cdn.test/stream/slow-drip', {
              dnsLookup: publicDns.lookupAll,
              allowUnpinnedFetch: true,
              fetchImpl: publicFetch,
              timeoutMs: 600,
            }),
          /abort|timed?\s*out/i,
        );
        const elapsedMs = Date.now() - startedAt;
        assert.ok(elapsedMs < 5_000, `Expected slow-drip timeout abort quickly, took ${elapsedMs}ms`);
      } finally {
        await fixture.close();
      }
    });
  });

  // =========================================================================
  // Group E: Tri-Platform Pure-Outbound WS Full E2E + 429 Retry-After
  // =========================================================================
  describe('Group E: Tri-Platform Pure-Outbound WS Full E2E + 429 Retry-After Backoff', () => {
    it('runs Feishu PBBP2 WS + Card 2.0 + 230099 downgrade + non-text 0-token notice + 429 Retry-After', async () => {
      clearFeishuTokenCache();
      const feishuSim = await createFeishuSimulator();
      const routedFetch = feishuSim.createRoutedFetch();
      const adapter = getChannelAdapter('feishu');
      const receivedEvents: Array<{ text: string; contextMeta?: Record<string, unknown> }> = [];
      let nonTextRunnerCalls = 0;
      const storeE = createPgChannelStore(ctx.dbHandle.db, makeCloudCipher());
      const coordE = createRedisChannelCoordinator(ctx.redis, ctx.eventBus, 'replica-e-feishu');
      let persistedFeishuId: string | null = null;
      let transport: Awaited<ReturnType<NonNullable<typeof adapter.startTransport>>> | undefined;
      try {
        const persistedFeishu = await storeE.create({
          id: randomUUID(),
          workspaceId: ctx.ownerA.workspaceId,
          ownerId: ctx.ownerA.userId,
          platform: 'feishu',
          name: 'Sim Feishu Persisted',
          enabled: true,
          transport: 'feishu_ws',
          config: normalizeChannelConfig('feishu', {
            domain: 'feishu',
            accessPolicy: 'pairing',
            allowedSenders: ['ou_user_1'],
          }),
          credentials: {
            appId: 'cli_sim_feishu',
            appSecret: ['sec', 'sim', 'feishu', '1234567890'].join('_'),
          },
          botIdentity: { botId: feishuSim.botOpenId, botName: 'Odi Feishu' },
          webhookSecretHash: null,
        });
        persistedFeishuId = persistedFeishu.id;

        const routerE = createChannelRouter({
          store: storeE,
          coordinator: coordE,
          runner: {
            async runTurn(_owner, input) {
              nonTextRunnerCalls += 1;
              return {
                chatId: input.chatId ?? 'c_feishu',
                state: 'idle',
                assistantText: `Echo: ${input.text}`,
                artifacts: [],
                approvals: [],
              };
            },
            async stopTurn() {},
            async answerApproval(_o, chatId) {
              return { chatId, state: 'idle', assistantText: '', artifacts: [], approvals: [] };
            },
            async getChat() {
              return null;
            },
          },
          publicOrigin: TEST_APP_ORIGIN,
          fetchImpl: routedFetch,
        });

        transport = await adapter.startTransport!(
          persistedFeishu,
          {
            onInbound: async (evt) => {
              receivedEvents.push({ text: evt.text, contextMeta: evt.contextMeta });
              await routerE.handleInbound(persistedFeishu, evt, { adapter });
            },
          },
          { fetchImpl: routedFetch },
        );
        await feishuSim.waitForWsConnection(5_000);

        const textPush = feishuSim.pushMessageEvent({
          chatId: 'oc_feishu_chat_1',
          senderOpenId: 'ou_user_1',
          text: 'hello feishu ws',
          chatType: 'p2p',
        });
        const ack = await feishuSim.waitForAck(textPush.seqId, 3_000);
        assert.equal(ack.within3s, true);
        await waitUntil(() => nonTextRunnerCalls >= 1, 3_000, 30, 'feishu text event routed');

        const runnerCallsBeforeImg = nonTextRunnerCalls;
        const beforeNonTextCalls = feishuSim.getApiCalls().length;
        const imgPush = feishuSim.pushNonTextEvent({
          chatId: 'oc_feishu_chat_1',
          senderOpenId: 'ou_user_1',
          messageType: 'image',
          chatType: 'p2p',
        });
        const imgAck = await feishuSim.waitForAck(imgPush.seqId, 3_000);
        assert.equal(imgAck.within3s, true);
        await waitUntil(
          () => feishuSim.getApiCalls().slice(beforeNonTextCalls).some((c) => c.path.includes('/im/v1/messages')),
          3_000,
          30,
          'feishu non-text friendly reply',
        );
        assert.equal(nonTextRunnerCalls, runnerCallsBeforeImg, 'Non-text image event must not dispatch to runner/LLM (0 tokens)');
        assert.equal(receivedEvents.some((e) => e.contextMeta?.nonTextAttachment === true), true);

        feishuSim.injectCardError230099(1, 230099);
        const beforeCardCalls = feishuSim.getApiCalls().length;
        const sendRes = await adapter.sendMessage(
          persistedFeishu,
          { chatId: 'oc_feishu_chat_1', title: 'Odi Card', text: 'Card body content', forceCard: true },
          routedFetch,
        );
        assert.ok(sendRes.messageId);
        const cardCalls = feishuSim.getApiCalls().slice(beforeCardCalls).filter((c) => c.path.includes('/im/v1/messages'));
        assert.equal(cardCalls.length, 2, 'Expected initial interactive card (230099) + plain-text downgrade');
        assert.equal((cardCalls[0]!.body as Record<string, unknown>).msg_type, 'interactive');
        assert.equal((cardCalls[1]!.body as Record<string, unknown>).msg_type, 'text');

        feishuSim.injectRateLimit429(1, 0);
        const before429Calls = feishuSim.getApiCalls().length;
        const retryRes = await adapter.sendMessage(
          persistedFeishu,
          { chatId: 'oc_feishu_chat_1', text: 'Retry after 429' },
          routedFetch,
        );
        assert.ok(retryRes.messageId);
        const after429 = feishuSim.getApiCalls().slice(before429Calls).filter((c) => c.path.includes('/im/v1/messages'));
        assert.equal(after429[0]!.statusCode, 429);
        assert.equal(after429[1]!.statusCode, 200);
      } finally {
        await transport?.stop();
        await feishuSim.close();
        if (persistedFeishuId) {
          await ctx.dbHandle.db.execute(sql`DELETE FROM channels WHERE id = ${persistedFeishuId}`);
        }
      }
    });

    it('runs Discord Gateway WS IDENTIFY + MESSAGE_CREATE + INTERACTION_CREATE + >2000 chunking + 429 Retry-After', async () => {
      const discordSim = await createDiscordSimulator();
      const routedFetch = discordSim.createRoutedFetch();
      const adapter = getChannelAdapter('discord');
      const nowIso = new Date().toISOString();
      const channel: DecryptedChannel = {
        id: 'ch_sim_discord',
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'discord',
        name: 'Sim Discord',
        enabled: true,
        transport: 'discord_gateway',
        config: normalizeChannelConfig('discord', {}),
        credentialsKeyVersion: 1,
        credentialsEncrypted: 'stub',
        webhookSecretHash: null,
        botIdentity: { botId: discordSim.botUserId, botName: 'Odi Discord' },
        status: 'connected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        credentials: { botToken: ['sim', 'discord', 'bot', 'token', '12345'].join('_') },
      };

      const receivedEvents: Array<{ text: string; interactionAction?: { kind: string; targetId?: string } }> = [];
      let transport: Awaited<ReturnType<NonNullable<typeof adapter.startTransport>>> | undefined;
      try {
        transport = await adapter.startTransport!(
          channel,
          {
            onInbound: async (evt) => {
              receivedEvents.push({ text: evt.text, interactionAction: evt.interactionAction });
            },
          },
          { fetchImpl: routedFetch },
        );
        await discordSim.waitForIdentify(5_000);
        assert.ok(discordSim.getIdentifies().length >= 1);

        discordSim.pushMessageCreate({
          channelId: '999001',
          guildId: '888001',
          authorId: '777001',
          content: 'create a racing game',
          mentionBot: true,
        });
        await waitUntil(() => receivedEvents.length >= 1, 3_000, 30, 'discord MESSAGE_CREATE');
        assert.equal(receivedEvents[0]!.text, 'create a racing game');

        discordSim.pushInteractionCreate({
          channelId: '999001',
          guildId: '888001',
          userId: '777001',
          type: 3,
          customId: 'deploy:publish',
        });
        await waitUntil(() => receivedEvents.length >= 2, 3_000, 30, 'discord INTERACTION_CREATE');
        assert.deepEqual(receivedEvents[1]!.interactionAction, { kind: 'deploy', targetId: 'publish' });

        const beforeChunk = discordSim.getRestCalls().length;
        await adapter.sendMessage(channel, { chatId: '999001', text: 'D'.repeat(4300) }, routedFetch);
        const chunkCalls = discordSim.getRestCalls().slice(beforeChunk).filter((c) => c.path.includes('/messages'));
        assert.ok(chunkCalls.length >= 3, `Expected >=3 chunks for 4300 chars, got ${chunkCalls.length}`);
        for (const call of chunkCalls) {
          const content = String((call.body as Record<string, unknown>).content ?? '');
          assert.ok(content.length <= 2000, `Discord chunk exceeded 2000 chars: ${content.length}`);
        }

        discordSim.injectRateLimit429(1, 0);
        const before429 = discordSim.getRestCalls().length;
        await adapter.sendMessage(channel, { chatId: '999001', text: 'discord 429 test' }, routedFetch);
        const after429 = discordSim.getRestCalls().slice(before429).filter((c) => c.path.includes('/messages'));
        assert.equal(after429[0]!.statusCode, 429);
        assert.equal(after429[1]!.statusCode, 200);
      } finally {
        await transport?.stop();
        await discordSim.close();
      }
    });

    it('runs Slack Socket Mode WS envelope_id ACK + app_mention + interactive + >3900 chunking + 429 Retry-After', async () => {
      const slackSim = await createSlackSimulator();
      const routedFetch = slackSim.createRoutedFetch();
      const adapter = getChannelAdapter('slack');
      const nowIso = new Date().toISOString();
      const channel: DecryptedChannel = {
        id: 'ch_sim_slack',
        workspaceId: ctx.ownerA.workspaceId,
        ownerId: ctx.ownerA.userId,
        platform: 'slack',
        name: 'Sim Slack',
        enabled: true,
        transport: 'slack_socket_mode',
        config: normalizeChannelConfig('slack', {}),
        credentialsKeyVersion: 1,
        credentialsEncrypted: 'stub',
        webhookSecretHash: null,
        botIdentity: { botId: slackSim.botUserId, botName: 'Odi Slack' },
        status: 'connected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        credentials: {
          botToken: ['xoxb', 'sim', 'slack', 'token', '12345'].join('-'),
          appToken: ['xapp', '1', 'sim', 'slack', 'app', 'token', '67890'].join('-'),
        },
      };

      const receivedEvents: Array<{ text: string; interactionAction?: { kind: string; targetId?: string } }> = [];
      let transport: Awaited<ReturnType<NonNullable<typeof adapter.startTransport>>> | undefined;
      try {
        transport = await adapter.startTransport!(
          channel,
          {
            onInbound: async (evt) => {
              receivedEvents.push({ text: evt.text, interactionAction: evt.interactionAction });
            },
          },
          { fetchImpl: routedFetch },
        );
        await slackSim.waitForWsConnection(1, 5_000);
        assert.ok(slackSim.getConnectionsOpenCount() >= 1);

        const mention = slackSim.pushAppMention({
          channel: 'C01SIMCHAN',
          user: 'U01HUMAN',
          text: 'ship the trailer',
        });
        const mentionAck = await slackSim.waitForEnvelopeAck(mention.envelopeId, 3_000);
        assert.equal(mentionAck.envelopeId, mention.envelopeId);
        await waitUntil(() => receivedEvents.length >= 1, 3_000, 30, 'slack app_mention');
        assert.equal(receivedEvents[0]!.text, 'ship the trailer');

        const inter = slackSim.pushInteractive({
          channel: 'C01SIMCHAN',
          user: 'U01HUMAN',
          kind: 'approve',
          targetId: 'apr_42',
        });
        const interAck = await slackSim.waitForEnvelopeAck(inter.envelopeId, 3_000);
        assert.equal(interAck.envelopeId, inter.envelopeId);
        await waitUntil(() => receivedEvents.length >= 2, 3_000, 30, 'slack interactive');
        assert.deepEqual(receivedEvents[1]!.interactionAction, { kind: 'approve', targetId: 'apr_42' });

        const beforeChunk = slackSim.getApiCalls().length;
        await adapter.sendMessage(channel, { chatId: 'C01SIMCHAN', text: 'S'.repeat(8200) }, routedFetch);
        const postCalls = slackSim.getApiCalls().slice(beforeChunk).filter((c) => c.path === SLACK_POST_MESSAGE_PATH);
        assert.ok(postCalls.length >= 3, `Expected >=3 Slack chunks for 8200 chars, got ${postCalls.length}`);
        for (const call of postCalls) {
          const text = String((call.body as Record<string, unknown>).text ?? '');
          assert.ok(text.length <= 3900, `Slack chunk exceeded 3900 chars: ${text.length}`);
        }

        slackSim.injectRateLimit429(1, 0);
        const before429 = slackSim.getApiCalls().length;
        await adapter.sendMessage(channel, { chatId: 'C01SIMCHAN', text: 'slack 429 test' }, routedFetch);
        const after429 = slackSim.getApiCalls().slice(before429).filter((c) => c.path === SLACK_POST_MESSAGE_PATH);
        assert.equal(after429[0]!.statusCode, 429);
        assert.equal(after429[1]!.statusCode, 200);
      } finally {
        await transport?.stop();
        await slackSim.close();
      }
    });
  });
});
