import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import { buildFeishuCardPayload } from '../../src/channels/adapters/feishu-cards.ts';
import { feishuPostHasAttachment, parseFeishuEventPayload } from '../../src/channels/adapters/feishu.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import { CHANNEL_TURN_WAIT_TIMEOUT_MS } from '../../src/channels/cloud-bridge-turn.ts';
import { DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS } from '../../src/channels/cloud-turn-job-types.ts';
import { createChannelInteraction } from '../../src/channels/interaction.ts';
import { deduplicateMotionExportArtifacts } from '../../src/channels/motion-export-dedup.ts';
import {
  buildPersonalAgentOutboundMessage,
  formatArtifactsLinks,
  formatDirectTurnResult,
  resolveMediaForReply,
} from '../../src/channels/router-helpers.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type {
  ChannelAdapter,
  ChannelArtifactSummary,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { runOdiBrainTurn } from '../../src/personal-agent/brain.ts';
import { createMemoryPersonalAgentStore } from '../../src/personal-agent/memory-store.ts';
import { mapArtifactsForMessage } from '../../src/personal-agent/meta-tools.ts';
import { buildSettledWorkerPayload } from '../../src/personal-agent/runtime-reconcile.ts';
import type { PersonalAgentSessionsPort } from '../../src/personal-agent/types.ts';
import { makeFeishuTestChannel } from './feishu-cases.test.ts';

export function registerFeishuDogfoodingTests() {
  test('OPEND-9730: channel polling timeouts cover 35m Pilot window and formatDirectTurnResult guards running/waiting states without green completion cards', async () => {
    assert.equal(CHANNEL_TURN_WAIT_TIMEOUT_MS, 35 * 60_000);
    assert.equal(DEFAULT_ASYNC_JOB_WATCH_TIMEOUT_MS, 35 * 60_000);

    const deps = {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as ChannelSuperAgentRunner,
      publicOrigin: 'https://studio.example.test',
    };
    const owner = { workspaceId: 'ws-9730', ownerId: 'owner-9730' };
    const zhEvent = {
      channelId: 'ch-1',
      platform: 'feishu' as const,
      eventId: 'ev-9730-zh',
      chatId: 'oc_9730',
      threadKey: 'oc_9730',
      senderId: 'ou_1',
      chatType: 'dm' as const,
      isMentioned: true,
      text: '帮我渲染一个 60 秒视频',
    };
    const enEvent = {
      ...zhEvent,
      eventId: 'ev-9730-en',
      text: 'Render a 60 second motion clip',
    };

    // 1. state === 'running' must never fall through to green 'done' / ready card
    const runningZh = await formatDirectTurnResult(
      deps,
      owner,
      zhEvent,
      {
        chatId: 'chat-run-1',
        state: 'running',
        assistantText: '',
        artifacts: [{ id: 'a1', kind: 'motion-export', projectId: 'p1', downloadUrl: assetMediaUrl('a1', 'v1') }],
        approvals: [],
      },
      true,
    );
    assert.equal(runningZh.cardTone, 'working');
    assert.notEqual(runningZh.cardTone, 'done');
    assert.equal(runningZh.statusLabel, '处理中');
    assert.doesNotMatch(runningZh.title ?? '', /已就绪|Ready/);
    assert.ok(runningZh.links?.some((l) => l.url === 'https://studio.example.test/agent/chat-run-1'));

    const runningEn = await formatDirectTurnResult(
      deps,
      owner,
      enEvent,
      {
        chatId: 'chat-run-2',
        state: 'running',
        assistantText: 'Rendering scene 3 of 5...',
        artifacts: [],
        approvals: [],
      },
      true,
    );
    assert.equal(runningEn.cardTone, 'working');
    assert.equal(runningEn.statusLabel, 'Working');
    assert.equal(runningEn.text, 'Rendering scene 3 of 5...');

    // 2. state === 'waiting' with empty approvals must return approval/waiting tone, never green 'done'
    const waitingZh = await formatDirectTurnResult(
      deps,
      owner,
      zhEvent,
      {
        chatId: 'chat-wait-1',
        state: 'waiting',
        assistantText: '',
        artifacts: [{ id: 'a2', kind: 'motion-project', projectId: 'p2' }],
        approvals: [],
      },
      true,
    );
    assert.equal(waitingZh.cardTone, 'approval');
    assert.notEqual(waitingZh.cardTone, 'done');
    assert.equal(waitingZh.statusLabel, '待确认');
    assert.doesNotMatch(waitingZh.title ?? '', /已就绪|Ready/);
    assert.ok(waitingZh.links?.some((l) => l.url === 'https://studio.example.test/agent/chat-wait-1'));

    const waitingEn = await formatDirectTurnResult(
      deps,
      owner,
      enEvent,
      {
        chatId: 'chat-wait-2',
        state: 'waiting',
        assistantText: 'Please confirm your preferred aspect ratio in Studio.',
        artifacts: [],
        approvals: [],
      },
      true,
    );
    assert.equal(waitingEn.cardTone, 'approval');
    assert.equal(waitingEn.statusLabel, 'Confirm');
    assert.equal(waitingEn.text, 'Please confirm your preferred aspect ratio in Studio.');
  });

  test('OPEND-9730: buildPersonalAgentOutboundMessage and buildSettledWorkerPayload guard running, waiting, and cancelled worker states', async () => {
    const publicOrigin = 'https://studio.example.test';
    const sampleArtifacts: ChannelArtifactSummary[] = [
      {
        id: 'exp-partial',
        kind: 'motion-export',
        title: 'Partial render',
        projectId: 'proj-9730',
        downloadUrl: `${assetMediaUrl('a-partial', 'v1')}?download=1`,
      },
    ];

    // 1. buildSettledWorkerPayload: state='waiting' with empty approvals -> status='waiting', never 'completed'
    const settledWaiting = buildSettledWorkerPayload(publicOrigin, 'Promo Video', {
      chatId: 'chat-pa-wait',
      state: 'waiting',
      assistantText: '',
      artifacts: sampleArtifacts,
      approvals: [],
    });
    assert.equal(settledWaiting.status, 'waiting');
    assert.doesNotMatch(settledWaiting.title, /^Finished:/);
    assert.doesNotMatch(settledWaiting.summary, /^Finished/);

    // 2. buildSettledWorkerPayload: state='running' -> status='in_progress', never 'completed'
    const settledRunning = buildSettledWorkerPayload(publicOrigin, 'Promo Video', {
      chatId: 'chat-pa-run',
      state: 'running',
      assistantText: '',
      artifacts: sampleArtifacts,
      approvals: [],
    });
    assert.equal(settledRunning.status, 'in_progress');
    assert.match(settledRunning.title, /^Still running:/);
    assert.doesNotMatch(settledRunning.title, /^Finished:/);
    assert.doesNotMatch(settledRunning.summary, /^Finished/);

    // 3. buildSettledWorkerPayload: state='cancelled' -> status='failed', Cancelled title
    const settledCancelled = buildSettledWorkerPayload(publicOrigin, 'Promo Video', {
      chatId: 'chat-pa-cancel',
      state: 'cancelled',
      assistantText: '',
      artifacts: sampleArtifacts,
      approvals: [],
    });
    assert.equal(settledCancelled.status, 'failed');
    assert.match(settledCancelled.title, /^Cancelled:/);
    assert.doesNotMatch(settledCancelled.title, /^Finished:/);

    // 4. buildPersonalAgentOutboundMessage: running -> working card (never green done / statusReady), skips media upload
    let readArtifactCalls = 0;
    const deps = {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: {
        runTurn: async () => { throw new Error('unused'); },
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async () => null,
        readArtifactBytes: async () => {
          readArtifactCalls += 1;
          return { bytes: Buffer.from('mp4'), mimeType: 'video/mp4', filename: 'partial.mp4' };
        },
      },
      publicOrigin,
    };
    const channel = makeFeishuTestChannel();
    const baseEvent = {
      channelId: channel.id,
      platform: 'feishu' as const,
      eventId: 'ev-9730-pa',
      chatId: 'oc_9730_pa',
      threadKey: 'oc_9730_pa',
      senderId: 'ou_1',
      chatType: 'dm' as const,
      isMentioned: true,
      text: 'Render promo video',
    };

    const runningCard = await buildPersonalAgentOutboundMessage({
      deps,
      owner: { workspaceId: 'ws-9730', ownerId: 'owner-9730' },
      channel,
      event: baseEvent,
      dryRun: false,
      paRes: {
        title: settledRunning.title,
        text: settledRunning.summary,
        links: settledRunning.links,
        artifacts: settledRunning.artifacts,
        actions: settledRunning.actions,
        workerResult: settledRunning.workerResult,
      },
    });
    assert.equal(runningCard.cardTone, 'working');
    assert.notEqual(runningCard.cardTone, 'done');
    assert.equal(runningCard.statusLabel, 'Working');
    assert.equal(runningCard.brandPortals, undefined);
    assert.equal(runningCard.media, undefined);

    // 5. buildPersonalAgentOutboundMessage: cancelled -> error/cancelled card (never green done / statusReady), skips media upload
    const cancelledCard = await buildPersonalAgentOutboundMessage({
      deps,
      owner: { workspaceId: 'ws-9730', ownerId: 'owner-9730' },
      channel,
      event: { ...baseEvent, eventId: 'ev-9730-pa-cancel', text: '渲染宣传视频' },
      dryRun: false,
      paRes: {
        title: settledCancelled.title,
        text: '任务已取消。',
        links: settledCancelled.links,
        artifacts: settledCancelled.artifacts,
        actions: settledCancelled.actions,
        workerResult: settledCancelled.workerResult,
      },
    });
    assert.equal(cancelledCard.cardTone, 'error');
    assert.notEqual(cancelledCard.cardTone, 'done');
    assert.equal(cancelledCard.statusLabel, '已停止');
    assert.equal(cancelledCard.brandPortals, undefined);
    assert.equal(cancelledCard.media, undefined);
    assert.equal(readArtifactCalls, 0, 'Non-terminal running/cancelled turns must not upload partial media');
  });

  test('OPEND-9728: deduplicates motion-export artifacts per projectId while preserving distinct projects and unattached exports', async () => {
    const artifacts = [
      {
        id: 'exp-p1-test',
        kind: 'motion-export',
        title: 'Self-test 2s render',
        projectId: 'proj-video-1',
        downloadUrl: `${assetMediaUrl('a-test', 'v1')}?download=1`,
      },
      {
        id: 'proj-p1',
        kind: 'motion-project',
        title: 'Promo Video',
        projectId: 'proj-video-1',
      },
      {
        id: 'exp-no-project-1',
        kind: 'motion-export',
        title: 'Standalone Clip A',
        downloadUrl: `${assetMediaUrl('a-free-1', 'v1')}?download=1`,
      },
      {
        id: 'exp-p1-final',
        kind: 'motion-export',
        title: 'Final 30s render',
        projectId: 'proj-video-1',
        downloadUrl: `${assetMediaUrl('a-final', 'v2')}?download=1`,
      },
      {
        id: 'exp-p2-final',
        kind: 'motion-export',
        title: 'Second Project Render',
        projectId: 'proj-video-2',
        downloadUrl: `${assetMediaUrl('a-p2', 'v1')}?download=1`,
      },
      {
        id: 'exp-no-project-2',
        kind: 'motion-export',
        title: 'Standalone Clip B',
        downloadUrl: `${assetMediaUrl('a-free-2', 'v1')}?download=1`,
      },
    ];

    // 1. Direct helper keeps only latest motion-export per projectId and preserves order
    const deduped = deduplicateMotionExportArtifacts(artifacts);
    assert.deepEqual(
      deduped.map((a) => a.id),
      ['proj-p1', 'exp-no-project-1', 'exp-p1-final', 'exp-p2-final', 'exp-no-project-2'],
    );

    // 2. formatArtifactsLinks omits superseded same-project export link and keeps latest + distinct projects
    const links = formatArtifactsLinks(
      {
        chatId: 'chat-9728',
        state: 'idle',
        assistantText: '视频已渲染完成',
        artifacts: [artifacts[0]!, artifacts[3]!, artifacts[4]!],
        approvals: [],
      },
      'https://studio.example.test',
      undefined,
      true,
    );
    assert.equal(links.some((l) => l.url.includes('/a-test/')), false, 'Earlier self-test export link must be excluded');
    assert.equal(links.some((l) => l.url.includes('/a-final/')), true, 'Final same-project export link must be kept');
    assert.equal(links.some((l) => l.url.includes('/a-p2/')), true, 'Distinct project export link must be kept');

    // 3. resolveMediaForReply uploads only the latest motion-export for proj-video-1 (plus proj-video-2)
    const readIds: string[] = [];
    const media = await resolveMediaForReply(
      {
        store: {} as ChannelStorePort,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => { throw new Error('unused'); },
          stopTurn: async () => {},
          answerApproval: async () => { throw new Error('unused'); },
          getChat: async () => null,
          readArtifactBytes: async (_owner, _chatId, art) => {
            readIds.push(art.id);
            return {
              bytes: Buffer.from('mp4-bytes'),
              mimeType: 'video/mp4',
              filename: `${art.id}.mp4`,
            };
          },
        },
        publicOrigin: 'https://studio.example.test',
      },
      { workspaceId: 'ws-9728', ownerId: 'owner-9728' },
      'chat-9728',
      [artifacts[0]!, artifacts[3]!, artifacts[4]!],
    );
    assert.deepEqual(readIds, ['exp-p1-final', 'exp-p2-final']);
    assert.equal(media.length, 2);

    // 4. buildPersonalAgentOutboundMessage strips superseded motion-export links as well
    const channel = makeFeishuTestChannel();
    const paOutbound = await buildPersonalAgentOutboundMessage({
      deps: {
        store: {} as ChannelStorePort,
        coordinator: createLocalChannelCoordinator(),
        runner: {} as ChannelSuperAgentRunner,
        publicOrigin: 'https://studio.example.test',
      },
      owner: { workspaceId: 'ws-9728', ownerId: 'owner-9728' },
      channel,
      event: {
        channelId: channel.id,
        platform: 'feishu',
        eventId: 'ev-9728-pa',
        chatId: 'oc_9728',
        threadKey: 'oc_9728',
        senderId: 'ou_1',
        chatType: 'dm',
        isMentioned: true,
        text: '渲染视频',
      },
      dryRun: true,
      paRes: {
        title: '视频已完成',
        text: '最终版视频已生成。',
        artifacts: [artifacts[0]!, artifacts[3]!],
        links: [
          { label: 'Download Self-test 2s render', url: `${assetMediaUrl('a-test', 'v1')}?download=1` },
          { label: 'Download Final 30s render', url: `${assetMediaUrl('a-final', 'v2')}?download=1` },
        ],
        actions: [],
      },
    });
    assert.equal(paOutbound.links?.some((l) => l.url.includes('/a-test/')), false);
    assert.equal(paOutbound.links?.some((l) => l.url.includes('/a-final/')), true);
  });

  test('OPEND-9728: Odi Personal Agent path uses last-wins motion-export dedup across mapArtifactsForMessage, brain, buildSettledWorkerPayload, and buildPersonalAgentOutboundMessage', async () => {
    const publicOrigin = 'https://studio.example.test';
    const export1: ChannelArtifactSummary = {
      id: 'exp-selftest-2s',
      kind: 'motion-export',
      title: 'Self-test 2s render',
      projectId: 'proj-odi-1',
      assetId: 'asset-self-test-1',
      versionId: 'ver-self-test-1',
      downloadUrl: `${assetMediaUrl('asset-self-test-1', 'ver-self-test-1')}?download=1`,
    };
    const export2: ChannelArtifactSummary = {
      id: 'exp-final-30s',
      kind: 'motion-export',
      title: 'Final 30s render',
      projectId: 'proj-odi-1',
      assetId: 'asset-final-2',
      versionId: 'ver-final-2',
      downloadUrl: `${assetMediaUrl('asset-final-2', 'ver-final-2')}?download=1`,
    };
    const export1NoAssetId: ChannelArtifactSummary = {
      id: 'exp-selftest-no-asset',
      kind: 'motion-export',
      title: 'Self-test 2s render',
      projectId: 'proj-odi-2',
      downloadUrl: `${assetMediaUrl('asset-old-no-id', 'v1')}?download=1`,
    };
    const export2NoAssetId: ChannelArtifactSummary = {
      id: 'exp-final-no-asset',
      kind: 'motion-export',
      title: 'Final 30s render',
      projectId: 'proj-odi-2',
      downloadUrl: `${assetMediaUrl('asset-new-no-id', 'v2')}?download=1`,
    };

    // 1. mapArtifactsForMessage keeps only export2 (both with and without assetId/versionId) and never resurrects export1 from textFallback
    const mapped = mapArtifactsForMessage(
      [export1, export2, export1NoAssetId, export2NoAssetId],
      `Self-test preview was at ${assetMediaUrl('asset-self-test-1', 'ver-self-test-1')}`,
    );
    assert.deepEqual(mapped.map((a) => a.id), ['exp-final-30s', 'exp-final-no-asset']);

    // 2. buildSettledWorkerPayload([export1, export2]) -> buildPersonalAgentOutboundMessage keeps and delivers ONLY export2
    const settled = buildSettledWorkerPayload(publicOrigin, 'Launch Promo', {
      chatId: 'chat-odi-9728',
      state: 'idle',
      assistantText: 'Final 30s promo video is ready.',
      artifacts: [export1, export2],
      approvals: [],
    });
    assert.deepEqual(settled.artifacts.map((a) => a.id), ['exp-final-30s']);
    assert.equal(settled.links.some((l) => l.url.includes('asset-self-test-1')), false);
    assert.equal(settled.links.some((l) => l.url.includes('asset-final-2')), true);

    const deliveredIds: string[] = [];
    const channel = makeFeishuTestChannel();
    const outbound = await buildPersonalAgentOutboundMessage({
      deps: {
        store: {} as ChannelStorePort,
        coordinator: createLocalChannelCoordinator(),
        runner: {
          runTurn: async () => { throw new Error('unused'); },
          stopTurn: async () => {},
          answerApproval: async () => { throw new Error('unused'); },
          getChat: async () => null,
          readArtifactBytes: async (_owner, _chatId, art) => {
            deliveredIds.push(art.id);
            return { bytes: Buffer.from('mp4-final'), mimeType: 'video/mp4', filename: `${art.id}.mp4` };
          },
        },
        publicOrigin,
      },
      owner: { workspaceId: 'ws-odi-9728', ownerId: 'owner-odi-9728' },
      channel,
      event: {
        channelId: channel.id,
        platform: 'feishu',
        eventId: 'ev-odi-9728',
        chatId: 'oc_odi_9728',
        threadKey: 'oc_odi_9728',
        senderId: 'ou_1',
        chatType: 'dm',
        isMentioned: true,
        text: 'Export final promo video',
      },
      dryRun: false,
      // Simulate stale summary paRes.artifacts=[export1] vs fresher workerResult.artifacts=[export1, export2]
      paRes: {
        title: settled.title,
        text: settled.summary,
        artifacts: [export1],
        links: [
          { label: 'Download Self-test 2s render', url: export1.downloadUrl! },
          ...settled.links,
        ],
        actions: settled.actions,
        workerResult: settled.workerResult,
      },
    });
    assert.deepEqual(deliveredIds, ['exp-final-30s'], 'Only fresher workerResult export2 must be uploaded as media');
    assert.equal(outbound.media?.length, 1);
    assert.equal(outbound.links?.some((l) => l.url.includes('asset-self-test-1')), false, 'Stale export1 link must be stripped');
    assert.equal(outbound.links?.some((l) => l.url.includes('asset-final-2')), true, 'Final export2 link must be delivered');

    // 3. runOdiBrainTurn dedupeArtifacts also keeps latest motion-export per projectId across multiple tool calls
    const store = createMemoryPersonalAgentStore();
    const owner = { workspaceId: 'ws-brain-9728', ownerId: 'owner-brain-9728' };
    const profile = await store.getProfile(owner);
    const sessions: PersonalAgentSessionsPort = {
      listSessions: async () => [{
        chatId: 'chat-odi-9728',
        title: 'Launch Promo',
        state: 'idle',
        updatedAt: new Date().toISOString(),
        messageCount: 2,
        artifactCount: 1,
        pendingApprovalCount: 0,
      }],
      inspectSession: async () => ({
        chatId: 'chat-odi-9728',
        title: 'Launch Promo',
        state: 'idle',
        updatedAt: new Date().toISOString(),
        messageCount: 2,
        artifactCount: 1,
        pendingApprovalCount: 0,
        digest: 'Earlier self-test run',
        artifacts: [export1],
        approvals: [],
      }),
      searchSessions: async () => [],
      createAndRunSession: async () => ({ chatId: 'chat-odi-9728', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      sendToSession: async () => ({ chatId: 'chat-odi-9728', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      stopSession: async () => {},
      answerSessionApproval: async () => ({ chatId: 'chat-odi-9728', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      renameSession: async () => true,
    };
    const brainOutcome = await runOdiBrainTurn({
      brain: {
        runTurn: async ({ executeTool }) => {
          await executeTool('sessions_inspect', { target: 'chat-odi-9728' });
          await executeTool('sessions_dispatch', { mode: 'continue', target: 'chat-odi-9728', prompt: 'Render full 30s version' });
          return { text: 'Updated render is ready.' };
        },
      },
      metaCtx: { owner, store, sessions, publicOrigin, schedulerSupported: false },
      owner,
      profile,
      messages: [],
      userText: 'Render full 30s version',
      source: { kind: 'channel', platform: 'feishu' },
      autoSavedMemories: [],
      turnOptions: { allowWebDeploy: false, requireDeployApproval: true },
      dispatchWorkerTask: async () => ({
        mode: 'completed',
        chatId: 'chat-odi-9728',
        state: 'idle',
        title: 'Launch Promo',
        assistantText: 'Final 30s render complete.',
        links: [{ label: 'Download Final 30s render', url: `${publicOrigin}${export2.downloadUrl}` }],
        artifacts: [export2],
        actions: [],
        workerResult: {
          chatId: 'chat-odi-9728',
          state: 'idle',
          assistantText: 'Final 30s render complete.',
          artifacts: [export1, export2],
          approvals: [],
        },
      }),
    });
    assert.ok(brainOutcome);
    assert.deepEqual(brainOutcome.artifacts?.map((a) => a.id), ['exp-final-30s']);
  });

  test('OPEND-9725: Feishu Card 2.0 renders up to 3 links in a single left-aligned 1x3 row and keeps 4 links in 2x2 rows', () => {
    const makeLinkCard = (count: number) =>
      buildFeishuCardPayload({
        chatId: 'oc_9725',
        title: '作品已就绪',
        cardTone: 'done',
        text: '请点击下方按钮。',
        links: Array.from({ length: count }, (_, idx) => ({
          label: `按钮 ${idx + 1}`,
          url: `https://studio.example.test/item/${idx + 1}`,
        })),
      });

    for (const count of [1, 2, 3]) {
      const card = makeLinkCard(count);
      const elements = (card.body as { elements: Array<Record<string, unknown>> }).elements;
      const rows = elements.filter((el) => el.tag === 'column_set') as Array<{
        flex_mode: string;
        horizontal_align: string;
        columns: Array<{ width: string }>;
      }>;
      assert.equal(rows.length, 1, `Expected ${count} link(s) to render on 1 single row`);
      assert.equal(rows[0]!.flex_mode, 'none');
      assert.equal(rows[0]!.horizontal_align, 'left');
      assert.equal(rows[0]!.columns.length, count);
      assert.ok(rows[0]!.columns.every((col) => col.width === 'auto'));
    }

    const card4 = makeLinkCard(4);
    const rows4 = ((card4.body as { elements: Array<Record<string, unknown>> }).elements)
      .filter((el) => el.tag === 'column_set') as Array<{
        flex_mode: string;
        horizontal_align: string;
        columns: Array<{ width: string }>;
      }>;
    assert.equal(rows4.length, 2, 'Expected 4 links to render as 2x2 rows');
    assert.deepEqual(rows4.map((r) => r.columns.length), [2, 2]);
  });

  test('Feishu post mixed text+image, pure-image post, audio, and media trigger Phase-1 attachment reply while plain text post flows normally', async () => {
    const feishuChannel = makeFeishuTestChannel({
      platform: 'feishu',
      transport: 'feishu_ws',
      config: normalizeChannelConfig('feishu', {
        domain: 'feishu',
        accessPolicy: 'allowlist',
        allowedSenders: ['ou_tester'],
      }),
    });

    // 1. Unit assertions on feishuPostHasAttachment
    assert.equal(
      feishuPostHasAttachment(JSON.stringify({
        title: '看看',
        content: [[{ tag: 'text', text: '帮我改这张图' }, { tag: 'img', image_key: 'img_direct' }]],
      })),
      true,
    );
    assert.equal(
      feishuPostHasAttachment(JSON.stringify({
        zh_cn: { content: [[{ tag: 'img', image_key: 'img_locale_zh' }]] },
      })),
      true,
    );
    assert.equal(
      feishuPostHasAttachment(JSON.stringify({
        en_us: { content: [[{ tag: 'media', file_key: 'file_vid_1' }]] },
      })),
      true,
    );
    assert.equal(
      feishuPostHasAttachment(JSON.stringify({
        zh_cn: { title: '纯文字', content: [[{ tag: 'text', text: '你好' }, { tag: 'a', text: '链接', href: 'https://example.com' }]] },
      })),
      false,
    );
    assert.equal(feishuPostHasAttachment('not-valid-json'), false);

    // 2. End-to-end parseFeishuEventPayload + router Phase-1 guard
    const sentCards: Array<{ title?: string; text: string; statusLabel?: string; cardTone?: string }> = [];
    const runTurnPrompts: string[] = [];
    const router = createChannelRouter({
      store: {
        getSession: async () => null,
        upsertSession: async () => ({}) as never,
        recordMessage: async () => ({}) as never,
        updateRuntimeState: async () => {},
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {
        runTurn: async (_owner, input) => {
          runTurnPrompts.push(input.text);
          return { chatId: 'c-post-text', state: 'idle', assistantText: '收到纯文字富文本', artifacts: [], approvals: [] };
        },
        stopTurn: async () => {},
        answerApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
        getChat: async () => null,
      },
      publicOrigin: 'https://studio.example.test',
    });
    const captureAdapter: ChannelAdapter = {
      ...getChannelAdapter('feishu'),
      sendMessage: async (_ch, msg) => {
        sentCards.push({ title: msg.title, text: msg.text, statusLabel: msg.statusLabel, cardTone: msg.cardTone });
        return { messageId: `m-${sentCards.length}` };
      },
      updateMessage: async () => {},
      addReaction: async () => null,
      removeReaction: async () => {},
    };

    const mixedPost = parseFeishuEventPayload(feishuChannel, {
      header: { event_id: 'ev-post-mixed', event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: 'om_post_mixed',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'post',
          content: JSON.stringify({
            zh_cn: {
              title: '',
              content: [[{ tag: 'text', text: '把这张图做成海报' }, { tag: 'img', image_key: 'img_mix_1' }]],
            },
          }),
        },
      },
    });
    const pureImgPost = parseFeishuEventPayload(feishuChannel, {
      header: { event_id: 'ev-post-img', event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: 'om_post_img',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'post',
          content: JSON.stringify({
            content: [[{ tag: 'img', image_key: 'img_only_1' }]],
          }),
        },
      },
    });
    const audioEvent = parseFeishuEventPayload(feishuChannel, {
      header: { event_id: 'ev-audio', event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: 'om_audio',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'audio',
          content: JSON.stringify({ file_key: 'file_audio_1', duration: 3000 }),
        },
      },
    });
    const mediaEvent = parseFeishuEventPayload(feishuChannel, {
      header: { event_id: 'ev-media', event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: 'om_media',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'media',
          content: JSON.stringify({ file_key: 'file_media_1', image_key: 'img_thumb_1' }),
        },
      },
    });
    const plainPost = parseFeishuEventPayload(feishuChannel, {
      header: { event_id: 'ev-post-plain', event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: 'om_post_plain',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'post',
          content: JSON.stringify({
            zh_cn: {
              title: '需求说明',
              content: [[{ tag: 'text', text: '帮我做一个霓虹配色咖啡海报' }]],
            },
          }),
        },
      },
    });

    assert.equal(mixedPost?.contextMeta?.nonTextAttachment, true);
    assert.equal(pureImgPost?.contextMeta?.nonTextAttachment, true);
    assert.equal(audioEvent?.contextMeta?.nonTextAttachment, true);
    assert.equal(mediaEvent?.contextMeta?.nonTextAttachment, true);
    assert.equal(plainPost?.contextMeta?.nonTextAttachment, undefined);

    for (const ev of [mixedPost!, pureImgPost!, audioEvent!, mediaEvent!]) {
      await router.handleInbound(feishuChannel, ev, { adapter: captureAdapter });
    }
    assert.equal(runTurnPrompts.length, 0, 'Attachment-bearing messages must never invoke runTurn in Phase 1');
    assert.equal(sentCards.length, 4);
    for (const card of sentCards) {
      assert.match(card.text, /纯文本/);
      assert.notEqual(card.cardTone, 'working');
      assert.notEqual(card.statusLabel, '处理中');
    }

    // Plain text post flows normally to runner
    await router.handleInbound(feishuChannel, plainPost!, { adapter: captureAdapter });
    assert.equal(runTurnPrompts.length, 1);
    assert.match(runTurnPrompts[0]!, /霓虹配色咖啡海报/);
  });

  test('channel interaction serializes in-flight progress PATCH before finish() so final card never reverts to working status', async () => {
    const feishuChannel = makeFeishuTestChannel();
    const patchOrder: Array<{ cardTone?: string; statusLabel?: string; text: string }> = [];
    let releaseSlowPatch!: () => void;
    let slowPatchStarted!: () => void;
    const slowPatchStartedPromise = new Promise<void>((resolve) => {
      slowPatchStarted = resolve;
    });

    const raceAdapter: ChannelAdapter = {
      platform: 'feishu',
      testConnection: async () => ({ ok: true }),
      sendMessage: async () => ({ messageId: 'om_card_race' }),
      updateMessage: async (_ch, _messageId, msg) => {
        if (msg.cardTone === 'working') {
          slowPatchStarted();
          await new Promise<void>((resolve) => {
            releaseSlowPatch = resolve;
          });
        }
        patchOrder.push({ cardTone: msg.cardTone, statusLabel: msg.statusLabel, text: msg.text });
      },
      addReaction: async () => null,
      removeReaction: async () => {},
    };

    const interaction = createChannelInteraction({
      channel: feishuChannel,
      event: {
        channelId: feishuChannel.id,
        platform: 'feishu',
        eventId: 'ev-race-patch',
        chatId: 'oc_race',
        threadKey: 'oc_race',
        messageId: 'om_user_race',
        senderId: 'ou_1',
        chatType: 'dm',
        isMentioned: true,
        text: '查看任务进度',
      },
      adapter: raceAdapter,
      fetchImpl: fetch,
      dryRun: false,
      ackDelayMs: 0,
      throttleMs: 0,
    });

    await interaction.start();
    await interaction.awaitInitialAck(500);
    const progressPromise = interaction.reportProgress('正在查看你的项目与任务…');
    await slowPatchStartedPromise;

    const finishPromise = interaction.finish({
      chatId: 'oc_race',
      replyToMessageId: 'om_user_race',
      title: 'OpenDesign · Odi',
      statusLabel: '开源',
      cardTone: 'info',
      text: '目前有 1 个进行中的任务。',
    });

    // Release the slow working PATCH while finish() is waiting on it.
    releaseSlowPatch();
    await Promise.all([progressPromise, finishPromise]);

    assert.equal(patchOrder.length, 2);
    assert.equal(patchOrder[0]!.cardTone, 'working');
    assert.equal(patchOrder[1]!.cardTone, 'info');
    assert.equal(patchOrder[1]!.statusLabel, '开源');
  });

  test('channel interaction finish() bounds hung progress PATCH drain and still delivers final card promptly', async () => {
    const feishuChannel = makeFeishuTestChannel();
    let hungPatchStarted!: () => void;
    const hungPatchStartedPromise = new Promise<void>((resolve) => {
      hungPatchStarted = resolve;
    });
    const deliveredFinals: OutboundChannelMessage[] = [];
    const recordedStatuses: string[] = [];

    const hungAdapter: ChannelAdapter = {
      platform: 'feishu',
      testConnection: async () => ({ ok: true }),
      sendMessage: async () => ({ messageId: 'om_card_hung' }),
      updateMessage: async (_ch, _messageId, msg) => {
        if (msg.cardTone === 'working') {
          hungPatchStarted();
          await new Promise<void>(() => {
            // Intentionally never settles to simulate a hung TCP PATCH
          });
        }
        deliveredFinals.push(msg);
      },
      addReaction: async () => null,
      removeReaction: async () => {},
    };

    const interaction = createChannelInteraction({
      channel: feishuChannel,
      event: {
        channelId: feishuChannel.id,
        platform: 'feishu',
        eventId: 'ev-hung-patch',
        chatId: 'oc_hung',
        threadKey: 'oc_hung',
        messageId: 'om_user_hung',
        senderId: 'ou_1',
        chatType: 'dm',
        isMentioned: true,
        text: 'Render final clip',
      },
      adapter: hungAdapter,
      fetchImpl: fetch,
      dryRun: false,
      ackDelayMs: 0,
      throttleMs: 0,
      patchDrainTimeoutMs: 40,
      onOutboundRecorded: async (_msg, status) => {
        recordedStatuses.push(status);
      },
    });

    await interaction.start();
    await interaction.awaitInitialAck(500);
    // Fire hung progress PATCH without awaiting its settlement.
    void interaction.reportProgress('Exporting deliverable…');
    await hungPatchStartedPromise;

    const t0 = Date.now();
    await interaction.finish({
      chatId: 'oc_hung',
      replyToMessageId: 'om_user_hung',
      title: 'OpenDesign · Ready',
      statusLabel: 'Ready',
      cardTone: 'done',
      text: 'Your final deliverable is ready.',
    });
    const elapsedMs = Date.now() - t0;

    assert.ok(elapsedMs < 1_000, `Expected finish() to recover promptly after 40ms drain timeout, took ${elapsedMs}ms`);
    assert.equal(deliveredFinals.length, 1);
    assert.equal(deliveredFinals[0]!.cardTone, 'done');
    assert.equal(deliveredFinals[0]!.text, 'Your final deliverable is ready.');
    assert.deepEqual(recordedStatuses, ['sent']);
  });

  test('OPEND-9730: working finish preserves working reaction and skips done superseded placeholder on update fallback', async () => {
    const channel = makeFeishuTestChannel();
    const addedReactions: string[] = [];
    const removedReactions: string[] = [];
    const updateCalls: OutboundChannelMessage[] = [];
    const sendCalls: OutboundChannelMessage[] = [];
    let progressSent = false;

    const adapter: ChannelAdapter = {
      platform: 'feishu',
      testConnection: async () => ({ ok: true }),
      sendMessage: async (_ch, msg) => {
        sendCalls.push(msg);
        if (!progressSent) {
          progressSent = true;
          return { messageId: 'om_prog_working', deliveryStage: 'provider_accepted' };
        }
        return { messageId: 'om_fallback_working', deliveryStage: 'provider_accepted' };
      },
      updateMessage: async (_ch, _msgId, msg) => {
        updateCalls.push(msg);
        throw new Error('feishu patch temporarily unavailable');
      },
      addReaction: async (_ch, _target, emoji) => {
        addedReactions.push(emoji);
        return { emoji, reactionId: `rx-${emoji}` };
      },
      removeReaction: async (_ch, _target, handle) => {
        removedReactions.push(handle.emoji);
      },
    };

    const interaction = createChannelInteraction({
      channel,
      event: {
        channelId: channel.id,
        platform: 'feishu',
        eventId: 'ev-working-tone',
        messageId: 'om_user_working',
        chatId: 'oc_working',
        threadKey: 'oc_working',
        senderId: 'ou_1',
        chatType: 'dm',
        isMentioned: true,
        text: '继续等待长视频渲染',
      },
      adapter,
      fetchImpl: fetch,
      dryRun: false,
      ackDelayMs: 0,
      throttleMs: 0,
    });

    await interaction.start();
    await interaction.awaitInitialAck(500);
    await interaction.finish({
      chatId: 'oc_working',
      replyToMessageId: 'om_user_working',
      title: 'Odi · 处理中',
      statusLabel: '处理中',
      cardTone: 'working',
      text: '任务仍在云端运行，完成后会自动发送结果。',
    });

    // Only the initial working reaction is added; no terminal done reaction swap occurs.
    assert.deepEqual(addedReactions, ['working']);
    assert.deepEqual(removedReactions, []);
    // Fallback sendMessage runs for the working card, and updateMessage is NOT called a second time with a done placeholder.
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0]!.cardTone, 'working');
    assert.equal(sendCalls.length, 2);
    assert.equal(sendCalls[1]!.cardTone, 'working');
  });
}
