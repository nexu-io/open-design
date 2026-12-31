import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { uuidForRequest } from '../../gateway/request-uuid.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import type { SuperAgentChat } from '../../shared/super-agent.ts';
import { feishuAdapter } from '../../src/channels/adapters/feishu.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import { createCloudChannelBridgeMethods, mapChatToTurnResult } from '../../src/channels/cloud-bridge-turn.ts';
import { createTurnJobConsumerHandler } from '../../src/channels/cloud-turn-job-bridge.ts';
import { ensureOdiWorkspaceLinkForOrigin } from '../../src/channels/cloud-turn-job-types.ts';
import {
  buildPersonalAgentOutboundMessage,
  formatArtifactsLinks,
  formatDirectTurnResult,
  resolveMediaDeliveryForReply,
} from '../../src/channels/router-helpers.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import { createInMemoryCloudTurnJobPort } from '../../src/channels/turn-job-port.ts';
import type {
  ChannelArtifactSummary,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  ChannelTurnExportStatus,
  DecryptedChannel,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createMemoryPersonalAgentStore } from '../../src/personal-agent/memory-store.ts';
import {
  buildSettledWorkerPayload,
  DISPATCH_RECONCILE_GRACE_MS,
  EXPORT_RECONCILE_GRACE_MS,
  needsReconciliation,
  reconcileWorkerStateLocked,
} from '../../src/personal-agent/runtime-reconcile.ts';
import {
  evaluateVideoDeliverableGate,
  extractExportJobIdFromArtifact,
} from '../../src/channels/video-delivery.ts';
import type { PersonalAgentSessionsPort } from '../../src/personal-agent/types.ts';

const ORIGIN = 'https://apps.open-design.test';
const OWNER = { workspaceId: 'ws-video-1', ownerId: 'owner-video-1' };

function makeFeishuChannel(): DecryptedChannel {
  return {
    id: 'ch-feishu-video',
    workspaceId: OWNER.workspaceId,
    ownerId: OWNER.ownerId,
    platform: 'feishu',
    name: 'Odi Feishu',
    enabled: true,
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_tester'],
    }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'enc',
    webhookSecretHash: null,
    botIdentity: { botId: 'ou_bot', botName: 'Odi' },
    status: 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    credentials: { appId: 'cli_test', appSecret: 'sec_test' },
  };
}

function makeFeishuEvent(text: string) {
  return {
    channelId: 'ch-feishu-video',
    platform: 'feishu' as const,
    eventId: 'ev-video-1',
    chatId: 'oc_video_1',
    threadKey: 'oc_video_1',
    messageId: 'om_user_1',
    senderId: 'ou_tester',
    chatType: 'dm' as const,
    isMentioned: true,
    text,
  };
}

test('P0-1: mapChatToTurnResult preserves turn export job IDs and consumer waits for async export completion or surfaces export failure', async () => {
  const exportJobId = '11111111-1111-4111-8111-111111111111';
  const chat = {
    id: 'chat-export-sync',
    title: 'Odi TikTok Promo',
    state: 'idle',
    updatedAt: 2000,
    messages: [
      { id: 'u1', role: 'user', text: '做一条 Odi TikTok 宣传短视频', createdAt: 1000, motionExportJobIds: [exportJobId] },
      { id: 'a1', role: 'assistant', text: '正在导出成片。', createdAt: 1500 },
    ],
    artifacts: [
      { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', title: 'Odi Promo', updatedAt: 1200 },
      { id: 'asset:aud:v1', kind: 'asset-audio', assetId: 'aud', versionId: 'v1', title: 'odi_promo_18s.mp3', mimeType: 'audio/mpeg', updatedAt: 1300 },
    ],
    approvals: [],
  } as unknown as SuperAgentChat;

  const mapped = mapChatToTurnResult(chat);
  assert.deepEqual(mapped.turnMotionExportJobIds, [exportJobId]);
  assert.equal(mapped.turnUserMessageId, 'u1');
  assert.equal(mapped.turnStartedAt, 1000);

  // 1. Export transitions queued -> running -> completed: consumer waits and enqueues done card with MP4 + without MP3
  const turnJobs = createInMemoryCloudTurnJobPort();
  let pollCount = 0;
  const readArtifacts: string[] = [];
  const runner: ChannelSuperAgentRunner = {
    runTurn: async () => mapped,
    stopTurn: async () => {},
    answerApproval: async () => mapped,
    getChat: async () => mapped,
    getExportJob: async (_owner, id): Promise<ChannelTurnExportStatus | null> => {
      assert.equal(id, exportJobId);
      pollCount += 1;
      if (pollCount === 1) return { jobId: id, state: 'queued', projectId: 'p1', outputName: 'odi_promo.mp4' };
      if (pollCount === 2) return { jobId: id, state: 'running', projectId: 'p1', outputName: 'odi_promo.mp4' };
      return {
        jobId: id,
        state: 'completed',
        projectId: 'p1',
        outputName: 'odi_promo.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 4 * 1024 * 1024,
      };
    },
    readArtifactBytes: async (_owner, _chatId, art) => {
      readArtifacts.push(art.id);
      return { bytes: Buffer.from('mp4-bytes'), mimeType: 'video/mp4', filename: 'odi_promo.mp4' };
    },
  };
  const sessions = {
    createAndRunSession: async () => mapped,
    sendToSession: async () => mapped,
  } as unknown as PersonalAgentSessionsPort;
  const store = {
    getByIdPublic: async () => makeFeishuChannel(),
    upsertSession: async () => ({}) as never,
  } as unknown as ChannelStorePort;

  const handler = createTurnJobConsumerHandler({
    turnJobs,
    routerDeps: { store, coordinator: createLocalChannelCoordinator(), runner, publicOrigin: ORIGIN },
    runner,
    sessions,
    asyncPollIntervalMs: 5,
    asyncWaitTimeoutMs: 5000,
  });

  const job = await turnJobs.submit({
    idempotencyKey: 'pa:async:req-export-ok',
    workspaceId: OWNER.workspaceId,
    channelId: 'ch-feishu-video',
    originSenderId: 'ou_tester',
    payload: {
      kind: 'pa_start_async',
      owner: OWNER,
      input: {
        title: 'Odi TikTok Promo',
        text: '做一条 Odi TikTok 宣传短视频',
        requestId: 'req-export-ok',
        channelId: 'ch-feishu-video',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_video_1',
          threadKey: 'oc_video_1',
          messageId: 'om_user_1',
          senderId: 'ou_tester',
          chatType: 'dm',
        },
      },
    },
  });
  await handler(job);
  assert.ok(pollCount >= 3, 'Consumer must wait until async export_render finishes');
  assert.deepEqual(readArtifacts, [`export:${exportJobId}`], 'Must upload only the completed video, not intermediate MP3');
  const callbacks = await turnJobs.claimPendingCallbacks!(10);
  assert.equal(callbacks.length, 1);
  const cbPayload = callbacks[0]!.payload as OutboundChannelMessage;
  assert.equal(cbPayload.cardTone, 'done');
  assert.equal(cbPayload.media?.length, 1);
  assert.equal(cbPayload.media?.[0]?.kind, 'video');
  assert.ok(cbPayload.links?.some((l) => l.url.includes(`/motion-api/exports/${exportJobId}/download`)));

  // 2. Export fails -> consumer delivers explicit error card with retry guidance, never done, zero MP3 uploaded
  const failTurnJobs = createInMemoryCloudTurnJobPort();
  const failReadIds: string[] = [];
  const failRunner: ChannelSuperAgentRunner = {
    ...runner,
    getExportJob: async (_owner, id) => ({
      jobId: id,
      state: 'failed',
      projectId: 'p1',
      errorMessage: 'FFmpeg renderer exited with code 1',
    }),
    readArtifactBytes: async (_owner, _chatId, art) => {
      failReadIds.push(art.id);
      return { bytes: Buffer.from('mp3'), mimeType: 'audio/mpeg', filename: 'odi_promo_18s.mp3' };
    },
  };
  const failHandler = createTurnJobConsumerHandler({
    turnJobs: failTurnJobs,
    routerDeps: { store, coordinator: createLocalChannelCoordinator(), runner: failRunner, publicOrigin: ORIGIN },
    runner: failRunner,
    sessions,
    asyncPollIntervalMs: 5,
    asyncWaitTimeoutMs: 500,
  });
  const failJob = await failTurnJobs.submit({
    idempotencyKey: 'pa:async:req-export-fail',
    workspaceId: OWNER.workspaceId,
    channelId: 'ch-feishu-video',
    originSenderId: 'ou_tester',
    payload: {
      kind: 'pa_start_async',
      owner: OWNER,
      input: {
        title: 'Odi TikTok Promo',
        text: '做一条 Odi TikTok 宣传短视频',
        requestId: 'req-export-fail',
        channelId: 'ch-feishu-video',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_video_1',
          threadKey: 'oc_video_1',
          messageId: 'om_user_1',
          senderId: 'ou_tester',
          chatType: 'dm',
        },
      },
    },
  });
  await failHandler(failJob);
  const failCallbacks = await failTurnJobs.claimPendingCallbacks!(10);
  const failPayload = failCallbacks[0]!.payload as OutboundChannelMessage;
  assert.equal(failPayload.cardTone, 'error');
  assert.equal(failPayload.statusLabel, '需处理');
  assert.match(failPayload.title ?? '', /导出失败/);
  assert.match(failPayload.text, /重试/);
  assert.equal(failPayload.media, undefined);
  assert.equal(failReadIds.length, 0);

  // 3. Export still running at polling deadline -> dedicated export_running card (not generic running), preserves links, records timeout telemetry
  const timeoutTurnJobs = createInMemoryCloudTurnJobPort();
  const trackedTimeoutEvents: Array<Record<string, unknown>> = [];
  const runningRunner: ChannelSuperAgentRunner = {
    ...runner,
    getExportJob: async (_owner, id) => ({ jobId: id, state: 'running', projectId: 'p1' }),
  };
  const runningHandler = createTurnJobConsumerHandler({
    turnJobs: timeoutTurnJobs,
    routerDeps: { store, coordinator: createLocalChannelCoordinator(), runner: runningRunner, publicOrigin: ORIGIN },
    runner: runningRunner,
    sessions,
    asyncPollIntervalMs: 10,
    asyncWaitTimeoutMs: 35,
    cloudTracking: {
      trackTurnFinished: (_actor, payload) => {
        trackedTimeoutEvents.push(payload as unknown as Record<string, unknown>);
        return true;
      },
    },
  });
  const runningJob = await timeoutTurnJobs.submit({
    idempotencyKey: 'pa:async:req-export-timeout',
    workspaceId: OWNER.workspaceId,
    channelId: 'ch-feishu-video',
    originSenderId: 'ou_tester',
    payload: {
      kind: 'pa_start_async',
      owner: OWNER,
      input: {
        title: 'Odi TikTok Promo',
        text: '做一条 Odi TikTok 宣传短视频',
        requestId: 'req-export-timeout',
        channelId: 'ch-feishu-video',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_video_1',
          threadKey: 'oc_video_1',
          messageId: 'om_user_1',
          senderId: 'ou_tester',
          chatType: 'dm',
        },
      },
    },
  });
  await runningHandler(runningJob);
  const runningCallbacks = await timeoutTurnJobs.claimPendingCallbacks!(10);
  const runningPayload = runningCallbacks[0]!.payload as OutboundChannelMessage;
  assert.equal(runningPayload.cardTone, 'working');
  assert.equal(runningPayload.statusLabel, '导出中', 'Export timeout must hit dedicated export_running branch');
  assert.match(runningPayload.title ?? '', /导出中/);
  assert.ok(runningPayload.links?.some((l) => l.url.includes('/editor/p1')), 'Must preserve Motion Studio link while exporting');
  assert.ok(runningPayload.links?.some((l) => l.url.includes('/agent/chat-export-sync')), 'Must preserve task link while exporting');
  assert.equal(runningPayload.media, undefined);
  assert.equal(trackedTimeoutEvents.length, 1);
  assert.equal(trackedTimeoutEvents[0]?.outcome, 'failure');
  assert.equal(trackedTimeoutEvents[0]?.failure_stage, 'timeout');
  assert.equal(trackedTimeoutEvents[0]?.is_usable_after_turn, false);
});

test('P0-2: video request with only motion-project and MP3 never reports completed on either direct or Personal Agent path', async () => {
  const readCalls: string[] = [];
  const deps = {
    store: {} as ChannelStorePort,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
      readArtifactBytes: async (_owner, _chatId, art) => {
        readCalls.push(art.id);
        return { bytes: Buffer.from('mp3-bytes'), mimeType: 'audio/mpeg', filename: 'odi_promo_18s.mp3' };
      },
    } satisfies ChannelSuperAgentRunner,
    publicOrigin: ORIGIN,
  };
  const projectAndAudio: ChannelArtifactSummary[] = [
    { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', title: 'Odi TikTok Promo', originTurnMessageId: 'u2', updatedAt: 2000 },
    {
      id: 'asset:aud1:v1',
      kind: 'asset-audio',
      assetId: 'aud1',
      versionId: 'v1',
      title: 'odi_promo_18s.mp3',
      mimeType: 'audio/mpeg',
      downloadUrl: `${assetMediaUrl('aud1', 'v1')}?download=1`,
      originTurnMessageId: 'u2',
      updatedAt: 2000,
    },
  ];
  // Also include a stale Turn 1 video to verify Turn 2 does not count Turn 1's video as Turn 2's deliverable.
  const staleTurn1Video: ChannelArtifactSummary = {
    id: 'export:old-turn-1',
    kind: 'motion-export',
    projectId: 'p0',
    jobId: '22222222-2222-4222-8222-222222222222',
    title: 'Old Turn 1 Video',
    downloadUrl: '/motion-api/exports/22222222-2222-4222-8222-222222222222/download',
    originTurnMessageId: 'u1',
    updatedAt: 500,
  };
  const turnResult = {
    chatId: 'chat-only-mp3',
    state: 'idle' as const,
    assistantText: '已生成配乐和工程。',
    artifacts: [staleTurn1Video, ...projectAndAudio],
    approvals: [],
    turnUserMessageId: 'u2',
    turnStartedAt: 1500,
  };
  const event = makeFeishuEvent('帮我制作 Odi 的 TikTok 宣传短视频');

  const direct = await formatDirectTurnResult(deps, OWNER, event, turnResult, false);
  assert.notEqual(direct.cardTone, 'done');
  assert.equal(direct.cardTone, 'info');
  assert.equal(direct.statusLabel, '待导出');
  assert.doesNotMatch(direct.title ?? '', /已就绪|已完成|Ready/);
  assert.match(direct.text, /尚未导出|未导出/);
  assert.equal(direct.media, undefined, 'Must not attach intermediate MP3 when final video is missing');
  assert.equal(readCalls.length, 0);

  const settled = buildSettledWorkerPayload(ORIGIN, 'Odi TikTok Promo', turnResult);
  const paOutbound = await buildPersonalAgentOutboundMessage({
    deps,
    owner: OWNER,
    channel: makeFeishuChannel(),
    event,
    dryRun: false,
    paRes: {
      title: settled.title,
      text: settled.summary,
      links: settled.links,
      artifacts: settled.artifacts,
      actions: settled.actions,
      workerResult: settled.workerResult,
    },
  });
  assert.notEqual(paOutbound.cardTone, 'done');
  assert.equal(paOutbound.statusLabel, '待导出');
  assert.match(paOutbound.title ?? '', /尚未成片/);
  assert.equal(paOutbound.media, undefined);
  assert.equal(readCalls.length, 0);
});

test('P0-3: cloud motion-export reads MP4 bytes under 15 MiB, reports oversize videos > 15 MiB with preserved auth-checked download link, and surfaces Feishu upload failure', async () => {
  const smallJobId = '33333333-3333-4333-8333-333333333333';
  const bigJobId = '44444444-4444-4444-8444-444444444444';
  let streamCalls = 0;

  const { channelRunner } = createCloudChannelAdapters({
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: {
      findMembership: async () => ({ role: 'owner' }) as never,
    },
    authMode: 'oidc',
    assets: {
      getAssetVersionMetadata: async (_actor, ref) => {
        if (ref.assetId === 'big-vid') {
          return {
            assetId: 'big-vid',
            versionId: 'v1',
            filename: 'odi_promo_big.mp4',
            mimeType: 'video/mp4',
            sizeBytes: 18 * 1024 * 1024,
          } as never;
        }
        throw new CloudError('NOT_FOUND', 'missing', { status: 404 });
      },
      openAssetVersionFile: async () => {
        throw new CloudError('ASSET_TOO_LARGE', 'too large', { status: 413 });
      },
    },
    exports: {
      getExport: async (_actor, id) => ({
        id,
        jobId: id,
        workspaceId: OWNER.workspaceId,
        projectId: 'p1',
        versionId: 'v1',
        revision: 'r1',
        state: 'completed',
        stage: 'completed',
        progress: 100,
        requestId: null,
        idempotencyKey: null,
        outputName: id === smallJobId ? 'small_promo.mp4' : 'large_promo.mp4',
        format: 'mp4',
        compositionPath: 'index.html',
        sizeBytes: id === smallJobId ? 2 * 1024 * 1024 : 16 * 1024 * 1024,
        mimeType: 'video/mp4',
        errorCode: null,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        terminalAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      getExportFileMetadata: async (_actor, id) => ({
        jobId: id,
        projectId: 'p1',
        filename: id === smallJobId ? 'small_promo.mp4' : 'large_promo.mp4',
        mimeType: 'video/mp4',
        sizeBytes: id === smallJobId ? 1024 : 16 * 1024 * 1024,
        sha256: 'a'.repeat(64),
        etag: '"etag"',
        s3Key: `ws/${OWNER.workspaceId}/exports/${id}.mp4`,
      }),
    },
    storage: {
      getObjectStream: async () => {
        streamCalls += 1;
        return { stream: Readable.from([Buffer.from('small-mp4-content')]) };
      },
    },
    publishApprovals: { require: async () => null },
    appOrigin: ORIGIN,
  });

  // 1. Cloud motion-export <= 15 MiB now reads MP4 bytes directly!
  const smallLoaded = await channelRunner.readArtifactBytes!(OWNER, 'chat-1', {
    id: `export:${smallJobId}`,
    kind: 'motion-export',
    jobId: smallJobId,
    url: `/motion-api/exports/${smallJobId}/view`,
    downloadUrl: `/motion-api/exports/${smallJobId}/download`,
    mimeType: 'video/mp4',
  });
  assert.ok(smallLoaded?.bytes);
  assert.equal(smallLoaded.bytes.toString(), 'small-mp4-content');
  assert.equal(smallLoaded.filename, 'small_promo.mp4');
  assert.equal(streamCalls, 1);

  // 2. Cloud motion-export > 15 MiB returns structured oversize without streaming bytes
  const bigLoaded = await channelRunner.readArtifactBytes!(OWNER, 'chat-1', {
    id: `export:${bigJobId}`,
    kind: 'motion-export',
    jobId: bigJobId,
    url: `/motion-api/exports/${bigJobId}/view`,
    downloadUrl: `/motion-api/exports/${bigJobId}/download`,
    mimeType: 'video/mp4',
  });
  assert.equal(bigLoaded?.skippedReason, 'oversize');
  assert.equal(bigLoaded?.sizeBytes, 16 * 1024 * 1024);
  assert.equal(streamCalls, 1, 'Oversize export must short-circuit on metadata before streaming S3');

  // 3. Asset Library video > 15 MiB also returns structured oversize
  const bigAsset = await channelRunner.readArtifactBytes!(OWNER, 'chat-1', {
    id: 'asset:big-vid:v1',
    kind: 'asset-video',
    assetId: 'big-vid',
    versionId: 'v1',
    mimeType: 'video/mp4',
  });
  assert.equal(bigAsset?.skippedReason, 'oversize');
  assert.equal(bigAsset?.sizeBytes, 18 * 1024 * 1024);

  // 4. End-to-end oversize reply with MP3 + 16 MiB MP4: no MP3 sent, explicit oversize notice, video download link preserved even after Open Odi CTA
  const deps = {
    store: {} as ChannelStorePort,
    coordinator: createLocalChannelCoordinator(),
    runner: channelRunner,
    publicOrigin: ORIGIN,
  };
  const bigTurnResult = {
    chatId: 'chat-big-video',
    state: 'idle' as const,
    assistantText: '视频已渲染完成！',
    artifacts: [
      { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', title: 'Odi Promo' },
      { id: 'asset:img1:v1', kind: 'asset-image', assetId: 'img1', versionId: 'v1', title: 'cover.png' },
      { id: 'asset:aud1:v1', kind: 'asset-audio', assetId: 'aud1', versionId: 'v1', title: 'odi_promo_18s.mp3', mimeType: 'audio/mpeg' },
      {
        id: `export:${bigJobId}`,
        kind: 'motion-export',
        projectId: 'p1',
        jobId: bigJobId,
        title: 'large_promo.mp4',
        url: `/motion-api/exports/${bigJobId}/view`,
        downloadUrl: `/motion-api/exports/${bigJobId}/download`,
        mimeType: 'video/mp4',
      },
    ],
    approvals: [],
  };
  const directOversize = ensureOdiWorkspaceLinkForOrigin(
    ORIGIN,
    '做一条 Odi TikTok 宣传短视频',
    await formatDirectTurnResult(deps, OWNER, makeFeishuEvent('做一条 Odi TikTok 宣传短视频'), bigTurnResult, false),
  );
  assert.equal(directOversize.cardTone, 'done');
  assert.equal(directOversize.media, undefined, 'Must not fall back to uploading MP3 when video is oversize');
  assert.match(directOversize.text, /16\.0 MB/);
  assert.match(directOversize.text, /15 MB/);
  assert.ok(
    directOversize.links?.some((l) => l.url === `${ORIGIN}/motion-api/exports/${bigJobId}/download`),
    'Auth-checked video download link must remain present after Open Odi button injection',
  );
  assert.ok(
    directOversize.links?.some((l) => l.url === `${ORIGIN}/agent/chat-big-video`),
    'Task link must remain present',
  );

  // 5. Feishu file upload failure appends explicit upload-failure notice to sent card
  const postedBodies: Array<{ url: string; body: string }> = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 3600 }), { status: 200 });
    }
    if (url.includes('/im/v1/files')) {
      return new Response(JSON.stringify({ code: 234006, msg: 'file size exceeds limit' }), { status: 400 });
    }
    postedBodies.push({ url, body: String(init?.body ?? '') });
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_sent_1' } }), { status: 200 });
  }) as typeof fetch;

  await feishuAdapter.sendMessage(
    makeFeishuChannel(),
    {
      chatId: 'oc_video_1',
      title: 'OpenDesign · 作品已就绪',
      cardTone: 'done',
      text: '视频已渲染完成！',
      links: [{ label: '下载视频', url: `${ORIGIN}/motion-api/exports/${smallJobId}/download` }],
      media: [{ kind: 'video', filename: 'odi_promo.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4') }],
    },
    fakeFetch,
  );
  assert.equal(postedBodies.length, 1);
  assert.match(postedBodies[0]!.body, /上传至当前聊天失败/);
  assert.match(postedBodies[0]!.body, /odi_promo\.mp4/);
});

test('P1-4: video tasks deliver final video without standalone intermediate MP3, while preserving explicit audio/stem requests', async () => {
  const uploaded: string[] = [];
  const deps = {
    store: {} as ChannelStorePort,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
      readArtifactBytes: async (_owner, _chatId, art) => {
        uploaded.push(art.id);
        return {
          bytes: Buffer.from('ok'),
          mimeType: art.mimeType ?? 'application/octet-stream',
          filename: art.title ?? art.id,
        };
      },
    } satisfies ChannelSuperAgentRunner,
    publicOrigin: ORIGIN,
  };

  const mixedArtifacts: ChannelArtifactSummary[] = [
    { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', title: 'Promo' },
    {
      id: 'asset:bgm:v1',
      kind: 'asset-audio',
      assetId: 'bgm',
      versionId: 'v1',
      title: 'odi_promo_18s.mp3',
      mimeType: 'audio/mpeg',
      downloadUrl: `${assetMediaUrl('bgm', 'v1')}?download=1`,
    },
    {
      id: 'export:final-vid',
      kind: 'motion-export',
      projectId: 'p1',
      jobId: '55555555-5555-4555-8555-555555555555',
      title: 'odi_promo_final.mp4',
      mimeType: 'video/mp4',
      downloadUrl: '/motion-api/exports/55555555-5555-4555-8555-555555555555/download',
    },
  ];

  // 1. Standard video prompt (even mentioning baked-in BGM/VO): only MP4 uploaded, audio link excluded
  uploaded.length = 0;
  const videoOnly = await resolveMediaDeliveryForReply(deps, OWNER, 'chat-mix', mixedArtifacts, {
    promptText: '帮我做一个带配音和背景音乐的 TikTok 宣传短视频',
  });
  assert.deepEqual(uploaded, ['export:final-vid']);
  assert.equal(videoOnly.media.length, 1);
  assert.equal(videoOnly.media[0]?.kind, 'video');

  const videoLinks = formatArtifactsLinks(
    { chatId: 'chat-mix', state: 'idle', assistantText: '', artifacts: mixedArtifacts, approvals: [] },
    ORIGIN,
    undefined,
    true,
    { promptText: '帮我做一个带配音和背景音乐的 TikTok 宣传短视频' },
  );
  assert.equal(videoLinks.some((l) => l.url.includes('/bgm/')), false);
  assert.equal(videoLinks.some((l) => l.url.includes('/exports/55555555-5555-4555-8555-555555555555/download')), true);

  // 2. Explicit standalone audio/stem request alongside video: keeps both MP4 and MP3
  uploaded.length = 0;
  const withStems = await resolveMediaDeliveryForReply(deps, OWNER, 'chat-mix', mixedArtifacts, {
    promptText: '帮我做宣传短视频，顺便把配乐 MP3 也单独发我',
  });
  assert.deepEqual(uploaded, ['export:final-vid', 'asset:bgm:v1']);
  assert.equal(withStems.media.length, 2);

  // 3. Pure audio request: delivers MP3 normally
  uploaded.length = 0;
  const audioOnly = await resolveMediaDeliveryForReply(deps, OWNER, 'chat-audio', [mixedArtifacts[1]!], {
    promptText: '帮我生成一段 18 秒产品配乐',
  });
  assert.deepEqual(uploaded, ['asset:bgm:v1']);
  assert.equal(audioOnly.media.length, 1);
  assert.equal(audioOnly.media[0]?.kind, 'audio');
});

test('P1-5: Feishu task chatId stays deterministic, startup reconciliation grace prevents premature Session removed/completed, and listChannelSuperAgentChats prioritizes active chats', async () => {
  // 1. Deterministic chatId parity between worker-channels dispatch and API createAndStart
  const requestId = 'pa-abcdef1234567890';
  const expectedChatId = uuidForRequest('og-chat', requestId);
  assert.match(expectedChatId, /^[0-9a-f-]{36}$/);

  // 2. Startup grace window prevents wiping freshly dispatched Feishu activity before API creates or flips chat to running
  const store = createMemoryPersonalAgentStore();
  const nowMs = Date.now();
  await store.updateProfile(OWNER, { activeWorkerChatId: expectedChatId });
  await store.upsertActivity(OWNER, {
    id: 'act-feishu-1',
    kind: 'task',
    title: 'Odi TikTok Promo',
    summary: 'Running in background…',
    status: 'in_progress',
    chatId: expectedChatId,
    platform: 'feishu',
  });

  // Case A: API has not persisted agent_chats row yet (sessions = []) within grace window
  const profileBefore = await store.getProfile(OWNER);
  const actsBefore = await store.listActivities(OWNER);
  assert.equal(needsReconciliation(profileBefore, [], actsBefore, nowMs + 5_000), false);
  const recA = await reconcileWorkerStateLocked(
    { store, sessions: { inspectSession: async () => null } as unknown as PersonalAgentSessionsPort, publicOrigin: ORIGIN },
    OWNER,
    [],
    nowMs + 5_000,
  );
  assert.equal(recA.profile.activeWorkerChatId, expectedChatId);
  assert.equal(recA.activities[0]?.status, 'in_progress');
  assert.notEqual(recA.activities[0]?.summary, 'Session removed.');

  // Case B: API created chat row with bootstrapping idle/0-message state within grace window
  const bootstrappingSession = [{
    chatId: expectedChatId,
    title: 'Odi TikTok Promo',
    state: 'idle' as const,
    updatedAt: new Date(nowMs + 2_000).toISOString(),
    messageCount: 0,
    artifactCount: 0,
    pendingApprovalCount: 0,
  }];
  assert.equal(needsReconciliation(profileBefore, bootstrappingSession, actsBefore, nowMs + 5_000), false);

  // Case C: After grace window expires, genuinely missing chat is reconciled cleanly
  assert.equal(needsReconciliation(profileBefore, [], actsBefore, nowMs + DISPATCH_RECONCILE_GRACE_MS + 5_000), true);

  // 3. listChannelSuperAgentChats keeps active/newest Feishu chat even when 45 older pinned chats exist
  const pinnedOld = Array.from({ length: 45 }, (_, idx) => ({
    id: `pinned-old-${idx}`,
    title: `Old pinned ${idx}`,
    state: 'idle' as const,
    updatedAt: 1000 + idx,
    createdAt: 1000 + idx,
    pinned: true,
    messageCount: 2,
    artifactCount: 0,
  }));
  const activeFeishu = {
    id: expectedChatId,
    title: 'Odi TikTok Promo',
    state: 'running' as const,
    updatedAt: 999_999,
    createdAt: 999_999,
    messageCount: 1,
    artifactCount: 0,
  };
  const bridgeMethods = createCloudChannelBridgeMethods({
    isClosing: () => false,
    resolveOwnerSessionContext: async () => ({
      directory: '/tmp/test',
      manager: {
        list: async () => [...pinnedOld, activeFeishu] as never,
        get: async (id: string) => ({
          id,
          title: id === expectedChatId ? 'Odi TikTok Promo' : id,
          state: id === expectedChatId ? 'running' : 'idle',
          updatedAt: id === expectedChatId ? 999_999 : 1000,
          messages: [{ id: 'u1', role: 'user', text: 'promo video', createdAt: 1 }],
          artifacts: [],
          approvals: [],
        }) as never,
      } as never,
      createRuntime: () => ({}),
    }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_a, _d, fn) => fn(),
    digestChat: () => '',
  });
  const listed = await bridgeMethods.listChannelSuperAgentChats({
    workspaceId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
  });
  assert.equal(listed.length, 40);
  assert.equal(listed[0]?.chatId, expectedChatId, 'Active Feishu task must rank first in Odi sessions list');

  // 4. Continue-turn dispatch grace and pending-export grace avoid premature completion
  const continueSession = [{
    chatId: expectedChatId,
    title: 'Odi TikTok Promo',
    state: 'idle' as const,
    updatedAt: new Date(nowMs - 30_000).toISOString(),
    messageCount: 4,
    artifactCount: 1,
    pendingApprovalCount: 0,
  }];
  assert.equal(
    needsReconciliation(profileBefore, continueSession, actsBefore, nowMs + 5_000),
    false,
    'Continuing an existing idle conversation must not immediately reconcile as completed before API bumps updatedAt',
  );
  const exportingSession = [{
    chatId: expectedChatId,
    title: 'Odi TikTok Promo',
    state: 'idle' as const,
    updatedAt: new Date(nowMs + 70_000).toISOString(),
    messageCount: 2,
    artifactCount: 1,
    pendingApprovalCount: 0,
    hasPendingExport: true,
  }];
  assert.equal(
    needsReconciliation(profileBefore, exportingSession, actsBefore, nowMs + 120_000),
    false,
    'Idle session with pending motion export must not be marked completed before export finishes',
  );
  assert.equal(
    needsReconciliation(profileBefore, exportingSession, actsBefore, nowMs + 70_000 + EXPORT_RECONCILE_GRACE_MS + 1_000),
    true,
    'Pending export grace must remain strictly bounded',
  );
});

test('Review regressions: resumeChatId single poll, transient export retry, non-video prompts, multi-turn isolation, origin check, and PA task link preservation', async () => {
  // 1. resumeChatId in pa_start_async must not double-poll waitForTerminalTurn and transient null getExportJob retries cleanly
  const store = {
    getByIdPublic: async () => makeFeishuChannel(),
    upsertSession: async () => ({}) as never,
  } as unknown as ChannelStorePort;
  const turnJobs = createInMemoryCloudTurnJobPort();
  const exportJobId = '55555555-5555-4555-8555-555555555555';
  let getChatCalls = 0;
  let exportLookupCalls = 0;
  const runner: ChannelSuperAgentRunner = {
    runTurn: async () => {
      throw new Error('runTurn should not be called on resumeChatId');
    },
    stopTurn: async () => {},
    answerApproval: async () => ({ chatId: 'chat-resume-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
    getChat: async () => {
      getChatCalls += 1;
      return {
        chatId: 'chat-resume-1',
        state: 'idle',
        assistantText: '视频已导出完成！',
        turnUserMessageId: 'msg-u-resume',
        turnStartedAt: 5000,
        turnMotionExportJobIds: [exportJobId],
        artifacts: [
          { id: 'motion:p-res', kind: 'motion-project', projectId: 'p-res', title: 'Promo', originTurnMessageId: 'msg-u-resume', updatedAt: 5100 },
        ],
        approvals: [],
      };
    },
    getExportJob: async (_owner, id) => {
      exportLookupCalls += 1;
      if (exportLookupCalls <= 2) return null; // transient DB blip
      return {
        jobId: id,
        state: 'completed',
        projectId: 'p-res',
        outputName: 'resumed_promo.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 2048,
      };
    },
    readArtifactBytes: async () => ({
      bytes: Buffer.from('mp4-bytes'),
      mimeType: 'video/mp4',
      filename: 'resumed_promo.mp4',
    }),
  };
  const sessions = {} as PersonalAgentSessionsPort;
  const handler = createTurnJobConsumerHandler({
    turnJobs,
    routerDeps: { store, coordinator: createLocalChannelCoordinator(), runner, publicOrigin: ORIGIN },
    runner,
    sessions,
    asyncPollIntervalMs: 5,
    asyncWaitTimeoutMs: 500,
  });
  const resumeJob = await turnJobs.submit({
    idempotencyKey: 'pa:async:resume-1',
    workspaceId: OWNER.workspaceId,
    channelId: 'ch-feishu-video',
    originSenderId: 'ou_tester',
    payload: {
      kind: 'pa_start_async',
      owner: OWNER,
      resumeChatId: 'chat-resume-1',
      input: {
        title: 'Promo',
        text: '做一条宣传短视频',
        requestId: 'req-resume-1',
        channelId: 'ch-feishu-video',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_video_1',
          threadKey: 'oc_video_1',
          messageId: 'om_user_1',
          senderId: 'ou_tester',
          chatType: 'dm',
        },
      },
    },
  });
  await handler(resumeJob);
  assert.equal(getChatCalls, 1, 'resumeChatId path must not execute a second waitForTerminalTurn');
  assert.equal(exportLookupCalls, 3, 'Transient null export lookup must retry and recover');
  const cbs = await turnJobs.claimPendingCallbacks!(10);
  const cbMsg = cbs[0]!.payload as OutboundChannelMessage;
  assert.equal(cbMsg.cardTone, 'done');
  assert.equal(cbMsg.media?.length, 1);
  assert.equal(cbMsg.media?.[0]?.filename, 'resumed_promo.mp4');

  // 2. Non-video prompts mentioning TikTok/video (cover poster, BGM, website) and Turn 2 text Q&A stay not_video
  const posterGate = evaluateVideoDeliverableGate({
    promptText: '帮我生成一张抖音封面海报',
    result: { turnUserMessageId: 'u-poster', turnStartedAt: 1000 },
    artifacts: [{ id: 'asset:img:v1', kind: 'asset-image', assetId: 'img', versionId: 'v1', originTurnMessageId: 'u-poster', updatedAt: 1100 }],
  });
  assert.equal(posterGate.status, 'not_video');

  const bgmGate = evaluateVideoDeliverableGate({
    promptText: '做一段视频配乐',
    result: { turnUserMessageId: 'u-bgm', turnStartedAt: 1000 },
    artifacts: [{ id: 'asset:aud:v1', kind: 'asset-audio', assetId: 'aud', versionId: 'v1', originTurnMessageId: 'u-bgm', updatedAt: 1100 }],
  });
  assert.equal(bgmGate.status, 'not_video');

  const websiteGate = evaluateVideoDeliverableGate({
    promptText: 'Design a website for our promo video',
    result: { turnUserMessageId: 'u-web', turnStartedAt: 1000 },
    artifacts: [{ id: 'design:d1', kind: 'design-project', projectId: 'd1', originTurnMessageId: 'u-web', updatedAt: 1100 }],
  });
  assert.equal(websiteGate.status, 'not_video');

  // Turn 2 pure-text Q&A after Turn 1 video must NOT trigger missing_video or re-upload Turn 1 media
  const readOnTurn2: string[] = [];
  const turn2Deps = {
    store: {} as ChannelStorePort,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
      readArtifactBytes: async (_o, _c, art) => {
        readOnTurn2.push(art.id);
        return { bytes: Buffer.from('old-video'), mimeType: 'video/mp4', filename: 'old.mp4' };
      },
    } satisfies ChannelSuperAgentRunner,
    publicOrigin: ORIGIN,
  };
  const turn2Msg = await formatDirectTurnResult(
    turn2Deps,
    OWNER,
    makeFeishuEvent('这个视频的节奏怎么优化？'),
    {
      chatId: 'chat-multi-turn',
      state: 'idle',
      assistantText: '建议把前 3 秒钩子压缩到 1.5 秒，并加快中段转场节奏。',
      turnUserMessageId: 'u-turn-2',
      turnStartedAt: 20_000,
      artifacts: [
        { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', originTurnMessageId: 'u-turn-1', updatedAt: 10_000 },
        {
          id: 'export:11111111-1111-4111-8111-111111111111',
          kind: 'motion-export',
          jobId: '11111111-1111-4111-8111-111111111111',
          url: '/motion-api/exports/11111111-1111-4111-8111-111111111111/view',
          downloadUrl: '/motion-api/exports/11111111-1111-4111-8111-111111111111/download',
          originTurnMessageId: 'u-turn-1',
          updatedAt: 10_500,
        },
      ],
      approvals: [],
    },
    false,
  );
  assert.equal(turn2Msg.cardTone, 'info', 'Pure text Turn 2 Q&A must not be rewritten as missing_video or done');
  assert.doesNotMatch(turn2Msg.title ?? '', /尚未成片/);
  assert.equal(readOnTurn2.length, 0, 'Turn 2 pure-text reply must not re-upload Turn 1 media');
  assert.ok(!turn2Msg.links?.some((l) => l.url.includes('/exports/')), 'Turn 2 must not leak Turn 1 download link');

  // 3. extractExportJobIdFromArtifact rejects external host URLs matching /api/exports/<uuid>/download
  const externalJobId = extractExportJobIdFromArtifact(
    {
      id: 'ext-1',
      kind: 'motion-export',
      downloadUrl: 'https://evil.example/api/exports/99999999-9999-4999-8999-999999999999/download',
    },
    ORIGIN,
  );
  assert.equal(externalJobId, null, 'External host URL must never be treated as a local export jobId');

  // 4. buildPersonalAgentOutboundMessage preserves /agent/:chatId even when 4+ deliverable links exist
  const paLinksMsg = await buildPersonalAgentOutboundMessage({
    deps: turn2Deps,
    owner: OWNER,
    channel: makeFeishuChannel(),
    event: makeFeishuEvent('做一条宣传短视频'),
    dryRun: true,
    paRes: {
      title: 'Odi',
      text: '视频已导出完成！',
      links: [
        { label: 'Preview 1', url: `${ORIGIN}/editor/p1` },
        { label: 'Preview 2', url: `${ORIGIN}/editor/p2` },
        { label: 'Preview 3', url: `${ORIGIN}/editor/p3` },
        { label: 'Preview 4', url: `${ORIGIN}/editor/p4` },
        { label: 'View task', url: `${ORIGIN}/agent/chat-pa-links` },
      ],
      artifacts: [],
      actions: [],
      activeWorkerChatId: 'chat-pa-links',
      workerResult: {
        chatId: 'chat-pa-links',
        state: 'idle',
        assistantText: '视频已导出完成！',
        artifacts: [
          { id: 'motion:p1', kind: 'motion-project', projectId: 'p1' },
        ],
        approvals: [],
      },
    },
  });
  assert.ok(
    paLinksMsg.links?.some((l) => l.url === `${ORIGIN}/agent/chat-pa-links`),
    'Personal Agent outbound card must retain /agent/:chatId even when gated with many deliverable links',
  );

  // 5. Personal Agent Turn 2 pure-text follow-up after Turn 1 video does NOT emit done/Ready or stale Turn 1 download/editor links
  const paTurn2Msg = await buildPersonalAgentOutboundMessage({
    deps: turn2Deps,
    owner: OWNER,
    channel: makeFeishuChannel(),
    event: makeFeishuEvent('这个视频的节奏怎么优化？'),
    dryRun: false,
    paRes: {
      title: 'Odi',
      text: '建议把前 3 秒钩子压缩到 1.5 秒，并加快中段转场。',
      links: [
        { label: 'Download Video', url: `${ORIGIN}/motion-api/exports/11111111-1111-4111-8111-111111111111/download` },
        { label: 'Edit Odi Promo', url: `${ORIGIN}/editor/p1` },
        { label: 'View task', url: `${ORIGIN}/agent/chat-pa-multi` },
      ],
      artifacts: [
        {
          id: 'export:11111111-1111-4111-8111-111111111111',
          kind: 'motion-export',
          url: `${ORIGIN}/motion-api/exports/11111111-1111-4111-8111-111111111111/view`,
          downloadUrl: `${ORIGIN}/motion-api/exports/11111111-1111-4111-8111-111111111111/download`,
        },
      ],
      actions: [],
      activeWorkerChatId: 'chat-pa-multi',
      workerResult: {
        chatId: 'chat-pa-multi',
        state: 'idle',
        assistantText: '建议把前 3 秒钩子压缩到 1.5 秒，并加快中段转场。',
        turnUserMessageId: 'u-pa-turn-2',
        turnStartedAt: 20_000,
        artifacts: [
          { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', originTurnMessageId: 'u-pa-turn-1', updatedAt: 10_000 },
          {
            id: 'export:11111111-1111-4111-8111-111111111111',
            kind: 'motion-export',
            jobId: '11111111-1111-4111-8111-111111111111',
            url: '/motion-api/exports/11111111-1111-4111-8111-111111111111/view',
            downloadUrl: '/motion-api/exports/11111111-1111-4111-8111-111111111111/download',
            originTurnMessageId: 'u-pa-turn-1',
            updatedAt: 10_500,
          },
        ],
        approvals: [],
      },
    },
  });
  assert.equal(paTurn2Msg.cardTone, 'info', 'Personal Agent Turn 2 pure-text reply must not emit done card');
  assert.notEqual(paTurn2Msg.statusLabel, '已完成');
  assert.ok(!paTurn2Msg.links?.some((l) => l.url.includes('/exports/')), 'Personal Agent Turn 2 must drop stale Turn 1 export link');
  assert.ok(!paTurn2Msg.links?.some((l) => l.url.includes('/editor/p1')), 'Personal Agent Turn 2 must drop stale Turn 1 editor link');
  assert.ok(paTurn2Msg.links?.some((l) => l.url === `${ORIGIN}/agent/chat-pa-multi`), 'Personal Agent Turn 2 must keep /agent/:chatId');
  assert.equal(paTurn2Msg.media, undefined);

  // 6. Motion project edit turn without video/export intent stays not_video (not missing_video)
  const editGate = evaluateVideoDeliverableGate({
    promptText: '把片头标题改成蓝色',
    result: { turnUserMessageId: 'u-edit', turnStartedAt: 30_000 },
    artifacts: [
      { id: 'motion:p1', kind: 'motion-project', projectId: 'p1', originTurnMessageId: 'u-edit', updatedAt: 30_500 },
    ],
  });
  assert.equal(editGate.status, 'not_video', 'Ordinary motion-project edit without export/video intent must not trigger missing_video');

  // 7. Feishu follow-up file message send failure surfaces a fallback notice instead of failing silently
  const sentPayloads: Array<{ msgType?: string; content?: string }> = [];
  const fileFailFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ code: 0, tenant_access_token: 'tok-test', expire: 3600 }), { status: 200 });
    }
    if (url.includes('/im/v1/files')) {
      return new Response(JSON.stringify({ code: 0, data: { file_key: 'file_k_1' } }), { status: 200 });
    }
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { msg_type?: string; content?: string };
    sentPayloads.push({ msgType: parsed.msg_type, content: parsed.content });
    if (parsed.msg_type === 'file') {
      return new Response(JSON.stringify({ code: 230001, msg: 'send file failed' }), { status: 400 });
    }
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_ok' } }), { status: 200 });
  }) as typeof fetch;
  await feishuAdapter.sendMessage(
    makeFeishuChannel(),
    {
      chatId: 'oc_video_1',
      title: 'OpenDesign · 作品已就绪',
      cardTone: 'done',
      text: '视频已渲染完成！',
      links: [{ label: '下载视频', url: `${ORIGIN}/motion-api/exports/11111111-1111-4111-8111-111111111111/download` }],
      media: [{ kind: 'video', filename: 'odi_final.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4') }],
    },
    fileFailFetch,
  );
  assert.ok(
    sentPayloads.some((p) => p.msgType === 'text' && /odi_final\.mp4/.test(p.content ?? '') && /失败/.test(p.content ?? '')),
    'Failed Feishu file-message post must emit a visible follow-up notice',
  );
});
