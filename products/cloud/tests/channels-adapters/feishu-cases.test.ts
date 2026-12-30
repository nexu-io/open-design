import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import { buildFeishuCardPayload, uploadFeishuMedia } from '../../src/channels/adapters/feishu-cards.ts';
import {
  clearFeishuTokenCache,
  feishuAdapter,
  feishuBaseUrl,
  getFeishuTenantToken,
  parseFeishuEventPayload,
} from '../../src/channels/adapters/feishu.ts';
import { getChannelAdapter } from '../../src/channels/adapters/index.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import { createChannelInteraction, markProgressMessageFinalized } from '../../src/channels/interaction.ts';
import {
  buildPersonalAgentOutboundMessage,
  formatArtifactsLinks,
  resolveMediaForReply,
} from '../../src/channels/router-helpers.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type {
  ChannelAdapter,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createAssetReadAliasRoutes } from '../../src/routes/assets.ts';
import { createFeishuSimulator } from '../harness/channel-simulator-feishu.ts';

export function makeFeishuTestChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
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

export function registerFeishuAdapterTests() {
const makeTestChannel = makeFeishuTestChannel;

test('Feishu adapter isolates group threads via message.thread_id and keeps consistent zh/en non-text attachment fallback (OPEND-8921, OPEND-8902)', async () => {
  const feishuChannel = makeTestChannel({
    platform: 'feishu',
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', { domain: 'feishu', accessPolicy: 'allowlist', allowedSenders: ['ou_tester'] }),
  });
  const larkChannel = makeTestChannel({
    platform: 'feishu',
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', { domain: 'lark', accessPolicy: 'allowlist', allowedSenders: ['ou_tester'] }),
  });

  // 1. Distinct topic thread_ids in the same Feishu group produce distinct threadKeys (even without root_id)
  const topicX = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-x', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_x',
        thread_id: 'omt_topic_x',
        chat_id: 'oc_group_1',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 PHOENIX-X' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  const topicY = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-y', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_y',
        thread_id: 'omt_topic_y',
        chat_id: 'oc_group_1',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 ORION-Y' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  assert.equal(topicX?.threadId, 'omt_topic_x');
  assert.equal(topicX?.threadKey, 'oc_group_1:omt_topic_x');
  assert.equal(topicY?.threadId, 'omt_topic_y');
  assert.equal(topicY?.threadKey, 'oc_group_1:omt_topic_y');
  assert.notEqual(topicX?.threadKey, topicY?.threadKey);

  // 2. Both image and file attachments on Feishu CN return consistent zh-CN non-contradictory copy, and Lark returns en-US
  const sentCards: Array<{ title?: string; text: string }> = [];
  const router = createChannelRouter({
    store: {
      getSession: async () => null,
      upsertSession: async () => ({}) as never,
      recordMessage: async () => ({}) as never,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => { throw new Error('must not run'); },
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async () => null,
    },
    publicOrigin: 'https://studio.example.test',
  });
  const captureAdapter = {
    ...getChannelAdapter('feishu'),
    sendMessage: async (_ch: DecryptedChannel, msg: { title?: string; text: string }) => {
      sentCards.push({ title: msg.title, text: msg.text });
      return { messageId: `m-${sentCards.length}` };
    },
  };

  const pngEvent = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-png', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: { message_id: 'om_png', chat_id: 'oc_dm', chat_type: 'p2p', message_type: 'image', content: JSON.stringify({ image_key: 'img_1' }) },
    },
  });
  const fileEvent = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-txt', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: { message_id: 'om_txt', chat_id: 'oc_dm', chat_type: 'p2p', message_type: 'file', content: JSON.stringify({ file_key: 'file_1' }) },
    },
  });
  const larkFileEvent = parseFeishuEventPayload(larkChannel, {
    header: { event_id: 'ev-lark-txt', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: { message_id: 'om_lark_txt', chat_id: 'oc_dm', chat_type: 'p2p', message_type: 'file', content: JSON.stringify({ file_key: 'file_2' }) },
    },
  });

  await router.handleInbound(feishuChannel, pngEvent!, { adapter: captureAdapter });
  await router.handleInbound(feishuChannel, fileEvent!, { adapter: captureAdapter });
  await router.handleInbound(larkChannel, larkFileEvent!, { adapter: captureAdapter });

  assert.equal(sentCards.length, 3);
  assert.match(sentCards[0]!.text, /纯文本/);
  assert.doesNotMatch(sentCards[0]!.text, /PNG\/JPEG\/WebP/i);
  assert.match(sentCards[1]!.text, /纯文本/, 'Feishu CN file attachment must also reply in zh-CN');
  assert.doesNotMatch(sentCards[1]!.text, /PNG\/JPEG\/WebP/i);
  assert.match(sentCards[2]!.text, /plain text/i, 'Lark international file attachment must reply in en-US');
  assert.doesNotMatch(sentCards[2]!.text, /PNG\/JPEG\/WebP/i);

  // 3. Feishu card callbacks preserve threadId/threadKey, and file/fallback image replies keep reply_in_thread
  const threadedCard = buildFeishuCardPayload({
    chatId: 'oc_group_1',
    threadId: 'omt_topic_x',
    replyToMessageId: 'om_x',
    text: 'Ready to publish',
    actions: [{ id: 'proj-1', sessionId: 'sess-1', label: 'Publish live', kind: 'deploy' }],
  });
  const cardBody = (threadedCard.body as { elements: Array<Record<string, unknown>> }).elements;
  const colSet = cardBody.find((el) => el.tag === 'column_set') as {
    columns: Array<{ elements: Array<{ behaviors: Array<{ value: Record<string, unknown> }> }> }>;
  };
  const callbackVal = colSet.columns[0]!.elements[0]!.behaviors[0]!.value;
  assert.equal(callbackVal.threadId, 'omt_topic_x');

  const cardClickEvent = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-card-1', event_type: 'card.action.trigger' },
    event: {
      operator: { open_id: 'ou_tester' },
      context: { open_chat_id: 'oc_group_1', open_message_id: 'om_card_1' },
      action: { value: callbackVal },
    },
  });
  assert.equal(cardClickEvent?.threadId, 'omt_topic_x');
  assert.equal(cardClickEvent?.threadKey, 'oc_group_1:omt_topic_x');

  // Card failure fallback posts both image and file with reply_in_thread: true
  const feishuCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const feishuFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/tenant_access_token/')) {
      return Response.json({ code: 0, tenant_access_token: 'tok-thread', expire: 7200 });
    }
    if (u.includes('/im/v1/images')) {
      return Response.json({ code: 0, data: { image_key: 'img_thread_1' } });
    }
    if (u.includes('/im/v1/files')) {
      return Response.json({ code: 0, data: { file_key: 'file_thread_1' } });
    }
    const parsed = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    feishuCalls.push({ url: u, body: parsed });
    if (parsed.msg_type === 'interactive') {
      return Response.json({ code: 230099, msg: 'card render error' }, { status: 400 });
    }
    return Response.json({ code: 0, data: { message_id: 'om_reply_1' } });
  }) as typeof fetch;

  await getChannelAdapter('feishu').sendMessage(
    feishuChannel,
    {
      chatId: 'oc_group_1',
      threadId: 'omt_topic_x',
      replyToMessageId: 'om_x',
      title: 'Topic Output',
      text: 'Delivered inside topic',
      media: [
        { kind: 'image', filename: 'poster.png', mimeType: 'image/png', bytes: Buffer.from('png-bytes') },
        { kind: 'file', filename: 'notes.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf-bytes') },
      ],
    },
    feishuFetch,
  );
  const imgCall = feishuCalls.find((c) => c.body.msg_type === 'image');
  const fileCall = feishuCalls.find((c) => c.body.msg_type === 'file');
  assert.equal(imgCall?.body.reply_in_thread, true, 'Fallback image in omt_* topic must set reply_in_thread');
  assert.equal(fileCall?.body.reply_in_thread, true, 'Supplementary file in omt_* topic must set reply_in_thread');
});

test('Feishu Card 2.0 wraps 4 link buttons into two left-aligned rows with localized numbered Chinese labels (OPEND-8922)', async () => {
  const channel = makeTestChannel({ platform: 'feishu', transport: 'feishu_ws' });
  const outbound = await buildPersonalAgentOutboundMessage({
    deps: {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: {} as ChannelSuperAgentRunner,
      publicOrigin: 'https://studio.example.test',
    },
    owner: { workspaceId: 'ws-1', ownerId: 'owner-1' },
    channel,
    event: {
      channelId: channel.id,
      platform: 'feishu',
      eventId: 'ev-8922',
      chatId: 'oc_dm_1',
      threadKey: 'oc_dm_1',
      senderId: 'ou_1',
      chatType: 'dm',
      isMentioned: true,
      text: '帮我画三张紫色极简星球海报',
    },
    dryRun: true,
    paRes: {
      title: '海报已完成',
      text: '已生成三张紫色极简星球海报。\n![preview](/cloud-api/super-agent/file-content?chatId=c-1&rootKey=workspace%3Ac-1&path=assets%2Fcosmic-1.png&raw=1)',
      artifacts: [
        { id: 'a1', kind: 'asset-image', title: 'Cosmic planet 3x4', downloadUrl: '/cloud-api/assets/a1/versions/v1/file?download=1' },
        { id: 'a2', kind: 'asset-image', title: 'Cyberpunk cat 4x3', downloadUrl: '/cloud-api/assets/a2/versions/v2/file?download=1' },
        { id: 'a3', kind: 'asset-image', title: 'Minimal sphere 1x1', downloadUrl: '/cloud-api/assets/a3/versions/v3/file?download=1' },
      ],
      links: [
        { label: 'Download Cosmic planet 3x4', url: '/cloud-api/assets/a1/versions/v1/file?download=1' },
        { label: 'Download Cosmic planet 3x4', url: '/cloud-api/assets/a1/versions/v1/file?download=1' },
        { label: 'Download Cyberpunk cat 4x3', url: '/cloud-api/assets/a2/versions/v2/file?download=1' },
        { label: 'Download Minimal sphere 1x1', url: '/cloud-api/assets/a3/versions/v3/file?download=1' },
      ],
      actions: [],
    },
  });

  // 3 deduplicated localized numbered download buttons + 打开 Odi = 4 buttons, zero raw English "Download ..."
  // Legacy /cloud-api/assets/... download links are also canonicalized to mounted /motion-api/assets/... URLs.
  assert.equal(outbound.links?.length, 4);
  assert.deepEqual(
    outbound.links!.map((l) => l.label),
    ['下载图片 1', '下载图片 2', '下载图片 3', '打开 Odi'],
  );
  assert.equal(
    outbound.links![0]!.url,
    `https://studio.example.test${assetMediaUrl('a1', 'v1')}?download=1`,
  );

  const card = buildFeishuCardPayload(outbound);
  const elements = (card.body as { elements: Array<Record<string, unknown>> }).elements;
  const markdownEl = elements.find((el) => el.tag === 'markdown') as { content: string };
  assert.equal(markdownEl.content.includes('/super-agent/file-content'), false, 'Markdown must not leak clickable /super-agent/file-content URLs');
  const linkRows = elements.filter((el) => el.tag === 'column_set') as Array<{
    flex_mode: string;
    horizontal_align: string;
    horizontal_spacing: string;
    columns: Array<{ width: string; weight?: number; elements: Array<{ text: { content: string } }> }>;
  }>;
  assert.equal(linkRows.length, 2, 'Expected 4 link buttons split across 2 rows');
  for (const row of linkRows) {
    assert.equal(row.flex_mode, 'none');
    assert.equal(row.horizontal_align, 'left');
    assert.equal(row.horizontal_spacing, '8px');
    assert.equal(row.columns.length, 2);
    for (const column of row.columns) {
      assert.equal(column.width, 'auto');
      assert.equal(column.weight, undefined);
    }
  }
  const renderedLabels = linkRows.flatMap((row) => row.columns.map((c) => c.elements[0]!.text.content));
  assert.deepEqual(renderedLabels, ['下载图片 1', '下载图片 2', '下载图片 3', '打开 Odi']);
});

test('Cloud channel runner reads Shelf _outputs image bytes for inline Feishu preview and strips fragile internal file-content buttons (OPEND-8923)', async () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const readModelCalls: Array<{ chatId?: string; rootKey: string; path: string }> = [];
  let membershipActive = true;

  const { channelRunner } = createCloudChannelAdapters({
    cloudBridgeEnabled: true,
    loadBridge: async () => ({
      runChannelSuperAgentTurn: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      stopChannelSuperAgentTurn: async () => {},
      answerChannelSuperAgentApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChannelSuperAgentChat: async () => null,
      readModelFile: async (_owner, file) => {
        if ('path' in file) {
          readModelCalls.push({ chatId: file.chatId, rootKey: file.rootKey, path: file.path });
          return pngBytes;
        }
        return undefined;
      },
    }),
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: {
      findMembership: async () => (membershipActive ? ({ role: 'editor' } as never) : null),
    },
    authMode: 'session',
    assets: { openAssetVersionFile: async () => { throw new Error('not indexed yet'); } },
    publishApprovals: { require: async () => null },
    appOrigin: 'https://studio.example.test',
  });

  // 1. readArtifactBytes falls back to bridge.readModelFile for /cloud-api/super-agent/file-content URLs
  const targetChatId = 'de742c11-8252-4a89-8610-e503310eebdd';
  const loaded = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: `pilot-asset:${targetChatId}:assets/purple-planet-poster-3x4.png`,
      kind: 'asset-image',
      title: 'Purple planet poster 3x4',
      url: `/cloud-api/super-agent/file-content?chatId=${targetChatId}&rootKey=workspace%3A${targetChatId}&path=assets%2Fpurple-planet-poster-3x4.png&raw=1&v=rev-2`,
    },
  );
  assert.ok(loaded, 'Expected Shelf _outputs image bytes to be loaded for inline channel preview');
  assert.deepEqual(loaded.bytes, pngBytes);
  assert.equal(loaded.mimeType, 'image/png');
  assert.equal(loaded.filename, 'purple-planet-poster-3x4.png');
  assert.deepEqual(readModelCalls, [{
    chatId: targetChatId,
    rootKey: `workspace:${targetChatId}`,
    path: 'assets/purple-planet-poster-3x4.png',
  }]);

  // 1b. Security checks: cross-chat chatId, foreign origin, rootId, project-scoped filePath without rootKey, and revoked membership all return null
  readModelCalls.length = 0;
  const crossChat = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: 'art-xchat',
      kind: 'asset-image',
      url: '/cloud-api/super-agent/file-content?chatId=other-chat&rootKey=workspace%3Aother-chat&path=assets%2Fsecret.png&raw=1',
    },
  );
  const foreignOrigin = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: 'art-foreign',
      kind: 'asset-image',
      url: `https://evil.example.test/cloud-api/super-agent/file-content?chatId=${targetChatId}&rootKey=workspace%3A${targetChatId}&path=assets%2Fsecret.png&raw=1`,
    },
  );
  const withRootId = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: 'art-rootid',
      kind: 'asset-image',
      url: `/cloud-api/super-agent/file-content?chatId=${targetChatId}&rootId=reg1&rootKey=registered%3Areg1&path=assets%2Fsecret.png&raw=1`,
    },
  );
  const projectScopedWithoutRoot = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: 'art-game-media',
      kind: 'asset-image',
      projectId: 'game-42',
      filePath: 'assets/sprite.png',
      url: `${CLOUD_API_PREFIX}/games/game-42/play/assets/sprite.png`,
    },
  );
  membershipActive = false;
  const revokedRead = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-max', ownerId: 'u-1' },
    targetChatId,
    {
      id: 'art-revoked',
      kind: 'asset-image',
      url: `/cloud-api/super-agent/file-content?chatId=${targetChatId}&rootKey=workspace%3A${targetChatId}&path=assets%2Fpurple-planet-poster-3x4.png&raw=1`,
    },
  );
  assert.equal(crossChat, null);
  assert.equal(foreignOrigin, null);
  assert.equal(withRootId, null);
  assert.equal(projectScopedWithoutRoot, null);
  assert.equal(revokedRead, null);
  assert.equal(readModelCalls.length, 0, 'Rejected reads must never invoke bridge.readModelFile');

  // 2. formatArtifactsLinks prefers confirmed /motion-api/assets/.../file?download=1 and omits unindexed internal file-content URLs
  const links = formatArtifactsLinks(
    {
      chatId: 'de742c11-8252-4a89-8610-e503310eebdd',
      state: 'idle',
      assistantText: '已完成海报生成',
      approvals: [],
      artifacts: [
        {
          id: 'art-indexed',
          kind: 'asset-image',
          title: 'Purple Minimal Planet Poster 3:4',
          assetId: 'asset-poster-1',
          versionId: 'ver-poster-1',
          url: '/cloud-api/super-agent/file-content?chatId=de742c11-8252-4a89-8610-e503310eebdd&rootKey=workspace%3Ade742c11-8252-4a89-8610-e503310eebdd&path=assets%2Fposter-1.png&raw=1',
        },
        {
          id: 'art-persisted-cloud-prefix',
          kind: 'asset-image',
          title: 'Persisted Legacy Prefix Poster',
          downloadUrl: '/cloud-api/assets/asset-poster-2/versions/ver-poster-2/file?download=1',
        },
        {
          id: 'art-unindexed',
          kind: 'asset-image',
          title: 'Unindexed Draft Poster',
          url: '/cloud-api/super-agent/file-content?chatId=de742c11-8252-4a89-8610-e503310eebdd&rootKey=workspace%3Ade742c11-8252-4a89-8610-e503310eebdd&path=assets%2Fposter-2.png&raw=1',
        },
      ],
    },
    'https://studio.example.test',
    undefined,
    true,
  );
  assert.equal(
    links.some((l) => l.url.includes('/super-agent/file-content')),
    false,
    'External channel buttons must not expose internal workspace file-content API links',
  );
  assert.equal(
    links.some((l) => l.url.includes('/cloud-api/assets/')),
    false,
    'Outbound channel download links must canonicalize /cloud-api/assets/ to /motion-api/assets/',
  );
  assert.ok(
    links.some((l) => l.label === '下载图片 1' && l.url === `https://studio.example.test${assetMediaUrl('asset-poster-1', 'ver-poster-1')}?download=1`),
    `Confirmed library asset should emit localized Download button pointing to ${LEGACY_API_PREFIX}/assets/.../file?download=1`,
  );
  assert.ok(
    links.some((l) => l.label === '下载图片 2' && l.url === `https://studio.example.test${assetMediaUrl('asset-poster-2', 'ver-poster-2')}?download=1`),
    `Persisted ${CLOUD_API_PREFIX}/assets/... downloadUrl should be canonicalized to ${LEGACY_API_PREFIX}/assets/.../file?download=1`,
  );
});

test('Feishu regular group isolates root messages and preserves root session when follow-up enters a thread (OPEND-8921)', async () => {
  const feishuChannel = makeTestChannel({
    platform: 'feishu',
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_tester'],
    }),
  });

  const sessions = new Map<string, {
    channelId: string;
    externalThreadKey: string;
    externalChatId: string;
    externalSenderId: string;
    superAgentChatId: string;
    contextMeta?: Record<string, unknown> | null;
  }>();
  const seenTurns: Array<{ chatId?: string; text: string }> = [];
  let chatCounter = 0;

  const router = createChannelRouter({
    store: {
      getSession: async (channelId, threadKey) => sessions.get(`${channelId}:${threadKey}`) ?? null,
      upsertSession: async (input) => {
        sessions.set(`${input.channelId}:${input.externalThreadKey}`, input);
        return input as never;
      },
      deleteSession: async (channelId, threadKey) => {
        sessions.delete(`${channelId}:${threadKey}`);
      },
      recordMessage: async () => ({}) as never,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async (_owner, input) => {
        seenTurns.push({ chatId: input.chatId, text: input.text });
        const chatId = input.chatId ?? `chat_${++chatCounter}`;
        return { chatId, state: 'idle', assistantText: `reply:${chatId}`, artifacts: [], approvals: [] };
      },
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async () => null,
    },
    publicOrigin: 'https://studio.example.test',
  });
  const captureAdapter = {
    ...getChannelAdapter('feishu'),
    sendMessage: async () => ({ messageId: 'om_bot_1' }),
    updateMessage: async () => {},
    addReaction: async () => null,
    removeReaction: async () => {},
  };

  // 1. Regular group root A (no thread_id, no root_id)
  const rootA = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-reg-a', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_root_a',
        chat_id: 'oc_group_reg',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 codename PHOENIX-X' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  assert.equal(rootA?.threadKey, 'oc_group_reg:om_root_a');
  await router.handleInbound(feishuChannel, rootA!, { adapter: captureAdapter });

  // 2. Regular group root B (no thread_id, no root_id) starts a distinct session
  const rootB = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-reg-b', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_root_b',
        chat_id: 'oc_group_reg',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 codename ORION-Y' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  assert.equal(rootB?.threadKey, 'oc_group_reg:om_root_b');
  await router.handleInbound(feishuChannel, rootB!, { adapter: captureAdapter });

  // 3. Thread A reply carries thread_id omt_a AND root_id om_root_a -> must reuse root A's chat_1, not lose context or collide with B
  const replyA = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-reg-a2', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_reply_a2',
        root_id: 'om_root_a',
        parent_id: 'om_root_a',
        thread_id: 'omt_a',
        chat_id: 'oc_group_reg',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 what is the codename?' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  assert.equal(replyA?.threadKey, 'oc_group_reg:omt_a');
  assert.equal(replyA?.contextMeta?.fallbackThreadKey, 'oc_group_reg:om_root_a');
  await router.handleInbound(feishuChannel, replyA!, { adapter: captureAdapter });

  assert.equal(seenTurns.length, 3);
  assert.equal(seenTurns[0]!.chatId, undefined, 'Root A creates chat_1');
  assert.equal(seenTurns[1]!.chatId, undefined, 'Root B creates distinct chat_2 without overwriting Root A');
  assert.equal(seenTurns[2]!.chatId, 'chat_1', 'Thread A follow-up must continue Root A session chat_1');

  // 4. Bare `/new` inside Thread A deletes both omt_a and fallback root key so the next message starts fresh (no resurrection).
  const resetA = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-reg-a-new', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_reply_a_new',
        root_id: 'om_root_a',
        parent_id: 'om_root_a',
        thread_id: 'omt_a',
        chat_id: 'oc_group_reg',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 /new' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  await router.handleInbound(feishuChannel, resetA!, { adapter: captureAdapter });

  const afterResetA = parseFeishuEventPayload(feishuChannel, {
    header: { event_id: 'ev-reg-a-fresh', event_type: 'im.message.receive_v1' },
    event: {
      sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
      message: {
        message_id: 'om_reply_a_fresh',
        root_id: 'om_root_a',
        parent_id: 'om_root_a',
        thread_id: 'omt_a',
        chat_id: 'oc_group_reg',
        chat_type: 'group',
        message_type: 'text',
        content: JSON.stringify({ text: '@_user_1 start fresh topic' }),
        mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
      },
    },
  }, 'bot_1');
  await router.handleInbound(feishuChannel, afterResetA!, { adapter: captureAdapter });
  assert.equal(seenTurns[3]!.chatId, undefined, 'Message after bare /new must start a fresh session, not resurrect root chat_1');
});

test('Feishu regular group top-level commands resolve latest session and top-level /new clears prior root (OPEND-8921)', async () => {
  const feishuChannel = makeTestChannel({
    platform: 'feishu',
    transport: 'feishu_ws',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'allowlist',
      allowedSenders: ['ou_tester'],
    }),
  });

  const sessions = new Map<string, {
    channelId: string;
    externalThreadKey: string;
    externalChatId: string;
    externalSenderId: string;
    superAgentChatId: string;
    contextMeta?: Record<string, unknown> | null;
  }>();
  const seenTurns: Array<{ chatId?: string; text: string }> = [];
  const stoppedChatIds: string[] = [];
  const deployedTargets: string[] = [];
  let chatCounter = 0;

  const router = createChannelRouter({
    store: {
      getSession: async (channelId, threadKey) => sessions.get(`${channelId}:${threadKey}`) ?? null,
      upsertSession: async (input) => {
        sessions.set(`${input.channelId}:${input.externalThreadKey}`, input);
        return input as never;
      },
      deleteSession: async (channelId, threadKey) => {
        sessions.delete(`${channelId}:${threadKey}`);
      },
      recordMessage: async () => ({}) as never,
      updateRuntimeState: async () => {},
    } as never,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async (_owner, input) => {
        seenTurns.push({ chatId: input.chatId, text: input.text });
        const chatId = input.chatId ?? `chat_cmd_${++chatCounter}`;
        return {
          chatId,
          state: 'idle',
          assistantText: `ok:${chatId}`,
          artifacts: [{ id: 'art-1', kind: 'game-project', title: 'Demo Game', projectId: 'proj_1' }],
          approvals: [],
        };
      },
      stopTurn: async (_owner, chatId) => { stoppedChatIds.push(chatId); },
      answerApproval: async () => ({ chatId: 'c1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async (_owner, chatId) => ({
        chatId,
        state: 'idle',
        assistantText: `status:${chatId}`,
        artifacts: [{ id: 'art-1', kind: 'game-project', title: 'Demo Game', projectId: 'proj_1' }],
        approvals: [],
      }),
    },
    deploy: {
      publishProject: async (_owner, input) => {
        deployedTargets.push(`${input.targetKind}:${input.projectId}`);
        return { status: 'published', url: 'https://share.example.test/p/1', targetKind: input.targetKind, projectId: input.projectId };
      },
      stopPublication: async (_owner, input) => ({ status: 'stopped', targetKind: input.targetKind, projectId: input.projectId }),
      getPublicationStatus: async (_owner, input) => ({ status: 'not_published', targetKind: input.targetKind, projectId: input.projectId }),
    },
    publicOrigin: 'https://studio.example.test',
  });
  const captureAdapter = {
    ...getChannelAdapter('feishu'),
    sendMessage: async () => ({ messageId: 'om_bot_cmd' }),
    updateMessage: async () => {},
    addReaction: async () => null,
    removeReaction: async () => {},
  };

  const makeGroupMsg = (eventId: string, messageId: string, text: string, extra: Record<string, unknown> = {}) =>
    parseFeishuEventPayload(feishuChannel, {
      header: { event_id: eventId, event_type: 'im.message.receive_v1' },
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_tester' } },
        message: {
          message_id: messageId,
          chat_id: 'oc_group_cmd',
          chat_type: 'group',
          message_type: 'text',
          content: JSON.stringify({ text: `@_user_1 ${text}` }),
          mentions: [{ key: '@_user_1', id: { open_id: 'bot_1' } }],
          ...extra,
        },
      },
    }, 'bot_1')!;

  // 1. Root prompt creates chat_cmd_1
  await router.handleInbound(feishuChannel, makeGroupMsg('ev-cmd-1', 'om_root_cmd_1', 'build a puzzle game'), { adapter: captureAdapter });
  assert.equal(seenTurns.length, 1);

  // 2. Top-level /status, /stop, and /deploy (no thread_id/root_id) must resolve chat_cmd_1
  const statusRes = await router.handleInbound(feishuChannel, makeGroupMsg('ev-cmd-status', 'om_cmd_status', '/status'), { adapter: captureAdapter });
  assert.equal(statusRes.command, 'status');
  assert.equal(statusRes.superAgentChatId, 'chat_cmd_1');

  const stopRes = await router.handleInbound(feishuChannel, makeGroupMsg('ev-cmd-stop', 'om_cmd_stop', '/stop'), { adapter: captureAdapter });
  assert.equal(stopRes.command, 'stop');
  assert.deepEqual(stoppedChatIds, ['chat_cmd_1']);

  const deployRes = await router.handleInbound(feishuChannel, makeGroupMsg('ev-cmd-deploy', 'om_cmd_deploy', '/deploy'), { adapter: captureAdapter });
  assert.equal(deployRes.command, 'deploy');
  assert.deepEqual(deployedTargets, ['game:proj_1']);

  // 3. Top-level /new clears both the chat alias and prior root session so replying to om_root_cmd_1 starts fresh
  const newRes = await router.handleInbound(feishuChannel, makeGroupMsg('ev-cmd-new', 'om_cmd_new', '/new'), { adapter: captureAdapter });
  assert.equal(newRes.command, 'new');

  await router.handleInbound(
    feishuChannel,
    makeGroupMsg('ev-cmd-after-new', 'om_reply_after_new', 'follow up', {
      thread_id: 'omt_after_new',
      root_id: 'om_root_cmd_1',
      parent_id: 'om_root_cmd_1',
    }),
    { adapter: captureAdapter },
  );
  assert.equal(seenTurns[1]!.chatId, undefined, 'Replying to prior root after top-level /new must start a fresh session');
});

test('channel interaction awaitInitialAck exposes placeholder/reaction, guards late handoff overwrite, and closes placeholder on fallback send (OPEND-8996)', async () => {
  const feishuChannel = makeTestChannel();
  const sent: OutboundChannelMessage[] = [];
  const updated: Array<{ messageId: string; msg: OutboundChannelMessage }> = [];
  let failFinalUpdateOnce = true;

  const stubAdapter: ChannelAdapter = {
    platform: 'feishu',
    testConnection: async () => ({ ok: true }),
    sendMessage: async (_ch, msg) => {
      sent.push(msg);
      return { messageId: `om_card_${sent.length}` };
    },
    updateMessage: async (_ch, messageId, msg) => {
      if (failFinalUpdateOnce && msg.text === 'Final deliverable') {
        failFinalUpdateOnce = false;
        throw new Error('card update rejected');
      }
      updated.push({ messageId, msg });
    },
    addReaction: async () => ({ emoji: 'Typing', reactionId: 'rx_1' }),
    removeReaction: async () => {},
  };

  // 1. awaitInitialAck returns initial placeholder + working reaction handle, and late handOffBackground does not overwrite finalized card.
  const interaction1 = createChannelInteraction({
    channel: feishuChannel,
    event: {
      channelId: feishuChannel.id,
      platform: 'feishu',
      eventId: 'ev-ack-1',
      chatId: 'oc_1',
      threadKey: 'oc_1',
      messageId: 'om_user_1',
      senderId: 'ou_1',
      chatType: 'dm',
      isMentioned: true,
      text: '帮我查一下进度',
    },
    adapter: stubAdapter,
    fetchImpl: fetch,
    dryRun: false,
    ackDelayMs: 0,
  });
  await interaction1.start();
  const ack = await interaction1.awaitInitialAck(500);
  assert.equal(ack.progressMessageId, 'om_card_1');
  assert.deepEqual(ack.workingReactionHandle, { emoji: 'Typing', reactionId: 'rx_1' });

  markProgressMessageFinalized('om_card_1');
  const updatesBeforeLateHandoff = updated.length;
  await interaction1.handOffBackground(
    { chatId: 'oc_1', text: 'Late working intro', cardTone: 'working' },
    { releaseTimers: true },
  );
  assert.equal(updated.length, updatesBeforeLateHandoff, 'Late handOffBackground must not overwrite a finalized progress card');

  // 2. When finish() updateMessage fails and falls back to sendMessage, placeholder is patched to superseded done state.
  const interaction2 = createChannelInteraction({
    channel: feishuChannel,
    event: {
      channelId: feishuChannel.id,
      platform: 'feishu',
      eventId: 'ev-fallback-2',
      chatId: 'oc_1',
      threadKey: 'oc_1',
      messageId: 'om_user_2',
      senderId: 'ou_1',
      chatType: 'dm',
      isMentioned: true,
      text: '帮我总结一下',
    },
    adapter: stubAdapter,
    fetchImpl: fetch,
    dryRun: false,
    ackDelayMs: 0,
  });
  await interaction2.start();
  await interaction2.awaitInitialAck(500);
  await interaction2.finish({
    chatId: 'oc_1',
    replyToMessageId: 'om_user_2',
    title: 'Done',
    text: 'Final deliverable',
    cardTone: 'done',
    forceCard: true,
  });
  assert.ok(sent.some((m) => m.text === 'Final deliverable'), 'Fallback sendMessage must deliver the final reply');
  const supersededUpdate = updated.find((u) => u.messageId === 'om_card_2' && u.msg.cardTone === 'done');
  assert.ok(supersededUpdate, 'Placeholder card must be updated out of working state after fallback send');

  // 3. When initial card fails (awaitInitialAck yields no progressMessageId), durable handOffBackground must NOT post an orphaned working card.
  let sendAttempts = 0;
  const failFirstSendAdapter: ChannelAdapter = {
    platform: 'feishu',
    testConnection: async () => ({ ok: true }),
    sendMessage: async () => {
      sendAttempts += 1;
      if (sendAttempts === 1) throw new Error('transient send error');
      return { messageId: 'om_orphan_should_not_exist' };
    },
    updateMessage: async () => {},
  };
  const interaction3 = createChannelInteraction({
    channel: feishuChannel,
    event: {
      channelId: feishuChannel.id,
      platform: 'feishu',
      eventId: 'ev-no-orphan-3',
      chatId: 'oc_1',
      threadKey: 'oc_1',
      messageId: 'om_user_3',
      senderId: 'ou_1',
      chatType: 'dm',
      isMentioned: true,
      text: '测试不创建孤儿卡',
    },
    adapter: failFirstSendAdapter,
    fetchImpl: fetch,
    dryRun: false,
    ackDelayMs: 0,
  });
  await interaction3.start();
  const ack3 = await interaction3.awaitInitialAck(500);
  assert.equal(ack3.progressMessageId, undefined);
  await interaction3.handOffBackground(
    { chatId: 'oc_1', text: 'Working intro', cardTone: 'working' },
    { releaseTimers: true },
  );
  assert.equal(sendAttempts, 1, 'Durable handoff must not create a new working card when awaitInitialAck had no progressMessageId');

  // 4. Cross-replica guard: checkStillRunning returning false prevents handOffBackground from overwriting a card finalized on another replica.
  let crossReplicaPatches = 0;
  const crossReplicaAdapter: ChannelAdapter = {
    platform: 'feishu',
    testConnection: async () => ({ ok: true }),
    sendMessage: async () => ({ messageId: 'om_card_cross_replica' }),
    updateMessage: async () => {
      crossReplicaPatches += 1;
    },
  };
  const interaction4 = createChannelInteraction({
    channel: feishuChannel,
    event: {
      channelId: feishuChannel.id,
      platform: 'feishu',
      eventId: 'ev-cross-4',
      chatId: 'oc_1',
      threadKey: 'oc_1',
      messageId: 'om_user_4',
      senderId: 'ou_1',
      chatType: 'dm',
      isMentioned: true,
      text: '测试跨副本防覆盖',
    },
    adapter: crossReplicaAdapter,
    fetchImpl: fetch,
    dryRun: false,
    ackDelayMs: 0,
  });
  await interaction4.start();
  const ack4 = await interaction4.awaitInitialAck(500);
  assert.equal(ack4.progressMessageId, 'om_card_cross_replica');
  await interaction4.handOffBackground(
    { chatId: 'oc_1', text: 'Late working intro', cardTone: 'working' },
    { releaseTimers: true, checkStillRunning: async () => false },
  );
  assert.equal(crossReplicaPatches, 0, 'handOffBackground must not patch once checkStillRunning reports job is terminal');
});

test('Feishu Card 2.0 img schema, multipart image MIME/extension, thumbnail fallback, and read-only /cloud-api/assets alias work end-to-end (OPEND-8923)', async () => {
  // 1. Feishu Card 2.0 img element uses scale_type: "fit_horizontal" (not deprecated Schema 1.0 mode)
  const card = buildFeishuCardPayload(
    { chatId: 'oc_1', title: 'Poster Ready', cardTone: 'done', text: 'Here is your poster.' },
    [{ imageKey: 'img_v3_poster_1', alt: 'poster.png' }],
  );
  const elements = (card.body as { elements: Array<Record<string, unknown>> }).elements;
  const imgEl = elements.find((el) => el.tag === 'img');
  assert.ok(imgEl, 'Expected Card 2.0 img element');
  assert.equal(imgEl.img_key, 'img_v3_poster_1');
  assert.equal(imgEl.scale_type, 'fit_horizontal');
  assert.equal(imgEl.preview, true);
  assert.equal('mode' in imgEl, false, 'Schema 2.0 img element must not emit legacy mode property');

  // 2. uploadFeishuMedia sets explicit image MIME + filename extension and routes >10MB unindexed images to im/v1/files
  const feishuChannel = makeTestChannel();
  const capturedUploads: Array<{ path: string; fieldName: string; fileName: string; fileType: string; size: number }> = [];
  const uploadFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const pathname = new URL(String(url)).pathname;
    const form = init?.body as FormData;
    const isImage = pathname.endsWith('/im/v1/images');
    const fileEntry = form.get(isImage ? 'image' : 'file') as File;
    capturedUploads.push({
      path: pathname,
      fieldName: isImage ? 'image' : 'file',
      fileName: fileEntry.name,
      fileType: fileEntry.type,
      size: fileEntry.size,
    });
    return Response.json({
      code: 0,
      data: isImage ? { image_key: 'img_v3_norm_1' } : { file_key: 'file_v3_big_1' },
    });
  }) as typeof fetch;

  const smallPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const oversizePng = Buffer.alloc(10 * 1024 * 1024 + 16, 1);
  const uploaded = await uploadFeishuMedia(
    feishuChannel,
    'tok-upload',
    {
      chatId: 'oc_1',
      text: 'Outputs ready',
      media: [
        { kind: 'image', filename: 'Purple Planet Poster', mimeType: 'image/png', bytes: smallPng },
        { kind: 'image', filename: 'ultra-4k-poster.png', mimeType: 'image/png', bytes: oversizePng },
      ],
    },
    uploadFetch,
  );
  assert.equal(uploaded.uploadedImages.length, 1);
  assert.equal(uploaded.uploadedImages[0]!.imageKey, 'img_v3_norm_1');
  assert.equal(uploaded.uploadedFiles.length, 1);
  assert.equal(uploaded.uploadedFiles[0]!.fileKey, 'file_v3_big_1');
  assert.deepEqual(capturedUploads[0], {
    path: '/open-apis/im/v1/images',
    fieldName: 'image',
    fileName: 'Purple Planet Poster.png',
    fileType: 'image/png',
    size: smallPng.byteLength,
  });
  assert.equal(capturedUploads[1]!.path, '/open-apis/im/v1/files');

  // 3. readArtifactBytes scans all URL candidates, falls back to w960 JPEG thumbnail on >10MB or AVIF, and resolveMediaForReply classifies image files
  const jpegThumb = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const thumbCalls: Array<{ assetId: string; versionId: string; spec?: string }> = [];
  let avifStreamClosed = false;
  const { channelRunner } = createCloudChannelAdapters({
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: { findMembership: async () => ({ role: 'editor' } as never) },
    authMode: 'session',
    assets: {
      openAssetVersionFile: async (_actor, ref) => {
        if (ref.assetId === 'asset-oversize') {
          throw new CloudError('QUOTA_EXCEEDED', 'Too large for inline upload', { status: 413 });
        }
        if (ref.assetId === 'asset-avif') {
          const body = (async function* () {
            try {
              yield Buffer.from('avif-raw');
            } finally {
              avifStreamClosed = true;
            }
          })();
          return {
            metadata: { filename: 'hero.avif', mimeType: 'image/avif' } as never,
            status: 200,
            contentLength: 16,
            body,
          };
        }
        if (ref.assetId === 'asset-avif-uncached') {
          return {
            metadata: { filename: 'uncached.avif', mimeType: 'image/avif' } as never,
            status: 200,
            contentLength: 16,
            body: (async function* () { yield Buffer.from('avif-raw'); })(),
          };
        }
        if (ref.assetId === 'asset-png-fallback') {
          throw new CloudError('QUOTA_EXCEEDED', 'Too large for inline upload', { status: 413 });
        }
        return {
          metadata: { filename: 'poster.png', mimeType: 'image/png' } as never,
          status: 200,
          contentLength: smallPng.byteLength,
          body: (async function* () { yield smallPng; })(),
        };
      },
      openAssetThumbnail: async (_actor, ref, opts) => {
        thumbCalls.push({ assetId: ref.assetId, versionId: ref.versionId, spec: opts?.spec });
        if (ref.assetId === 'asset-avif-uncached') {
          return {
            contentType: 'image/avif',
            contentLength: 8,
            etag: '"avif-raw"',
            cached: false,
            body: (async function* () { yield Buffer.from('avif-raw'); })(),
          };
        }
        if (ref.assetId === 'asset-png-fallback') {
          return {
            contentType: 'image/png',
            contentLength: smallPng.byteLength,
            etag: '"png-raw"',
            cached: false,
            body: (async function* () { yield smallPng; })(),
          };
        }
        return {
          contentType: 'image/jpeg',
          contentLength: jpegThumb.byteLength,
          etag: '"thumb"',
          cached: true,
          body: (async function* () { yield jpegThumb; })(),
        };
      },
    },
    publishApprovals: { require: async () => null },
    appOrigin: 'https://studio.example.test',
  });

  // Scans previewUrl even when downloadUrl is non-asset
  const fromPreview = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-preview-scan',
      kind: 'file',
      title: 'Poster File',
      mimeType: 'image/png',
      downloadUrl: 'https://studio.example.test/agent/chat-1',
      previewUrl: assetMediaUrl('asset-ok', 'ver-ok'),
    },
  );
  assert.ok(fromPreview);
  assert.deepEqual(fromPreview.bytes, smallPng);

  // Oversize (>10MB) falls back to w960 JPEG thumbnail
  const oversizeLoaded = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-big',
      kind: 'asset-image',
      title: 'Huge Poster',
      downloadUrl: `${assetMediaUrl('asset-oversize', 'ver-big')}?download=1`,
    },
  );
  assert.ok(oversizeLoaded);
  assert.equal(oversizeLoaded.mimeType, 'image/jpeg');
  assert.equal(oversizeLoaded.filename, 'Huge Poster.jpg');
  assert.deepEqual(oversizeLoaded.bytes, jpegThumb);

  // Unsupported AVIF closes original async generator stream and falls back to w960 JPEG thumbnail
  const avifLoaded = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-avif',
      kind: 'asset-image',
      title: 'Avif Poster',
      downloadUrl: `${assetMediaUrl('asset-avif', 'ver-avif')}?download=1`,
    },
  );
  assert.ok(avifLoaded);
  assert.equal(avifStreamClosed, true, 'Skipped AVIF async generator stream must run finally cleanup before thumbnail fallback');
  assert.equal(avifLoaded.mimeType, 'image/jpeg');

  // Uncached thumbnail returning unsupported AVIF is rejected instead of mislabeled as .jpg; uncached PNG keeps .png
  const avifUncached = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-avif-uncached',
      kind: 'asset-image',
      title: 'Uncached Avif',
      downloadUrl: `${assetMediaUrl('asset-avif-uncached', 'ver-u1')}?download=1`,
    },
  );
  assert.equal(avifUncached, null, 'Uncached AVIF fallback must be rejected rather than mislabeled as JPEG');

  const pngFallback = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-png-fallback',
      kind: 'asset-image',
      title: 'Oversize Png',
      downloadUrl: `${assetMediaUrl('asset-png-fallback', 'ver-p1')}?download=1`,
    },
  );
  assert.ok(pngFallback);
  assert.equal(pngFallback.mimeType, 'image/png');
  assert.equal(pngFallback.filename, 'Oversize Png.png');
  assert.deepEqual(thumbCalls.map((c) => c.spec), ['w960', 'w960', 'w960', 'w960']);

  // Protocol-relative URLs (//evil.example/... and /\evil.example/...) are rejected by origin checks
  const protoRelAsset = await channelRunner.readArtifactBytes!(
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    {
      id: 'art-proto-rel',
      kind: 'asset-image',
      downloadUrl: '//evil.example.test/cloud-api/assets/asset-ok/versions/ver-ok/file',
    },
  );
  assert.equal(protoRelAsset, null, 'Protocol-relative asset URL must not bypass origin validation');

  const protoRelLinks = formatArtifactsLinks(
    {
      chatId: 'chat-1',
      state: 'idle',
      assistantText: 'done',
      approvals: [],
      artifacts: [
        {
          id: 'art-evil-1',
          kind: 'asset-image',
          downloadUrl: '//evil.example.test/cloud-api/assets/a1/versions/v1/file?download=1',
        },
        {
          id: 'art-evil-2',
          kind: 'asset-image',
          downloadUrl: '/\\evil.example.test/cloud-api/assets/a2/versions/v2/file?download=1',
        },
      ],
    },
    'https://studio.example.test',
    undefined,
    true,
  );
  assert.equal(
    protoRelLinks.some((l) => l.url.includes('/assets/a1/') || l.url.includes('/assets/a2/')),
    false,
    'Protocol-relative cross-origin URLs must never be rewritten into same-origin asset links',
  );

  // resolveMediaForReply includes image-typed file artifacts and emits kind="image"
  const media = await resolveMediaForReply(
    {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: channelRunner,
      publicOrigin: 'https://studio.example.test',
    },
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-1',
    [
      {
        id: 'art-file-img',
        kind: 'file',
        title: 'Delivered Poster',
        mimeType: 'image/png',
        previewUrl: assetMediaUrl('asset-ok', 'ver-ok'),
      },
    ],
  );
  assert.equal(media.length, 1);
  assert.equal(media[0]!.kind, 'image');

  // 4. Read-only /cloud-api/assets/:id/versions/:vid/file alias enforces workspace auth and blocks writes
  let activeAuth: { workspaceId: string; userId: string; role: 'editor'; scopes: string[]; authMode: 'session'; authMethod: 'session_cookie'; entry: 'web' } | undefined;
  const aliasHost = new Hono();
  aliasHost.route(
    '/cloud-api/assets',
    createAssetReadAliasRoutes({
      assetService: {
        getAssetVersionMetadata: async () => ({
          filename: 'poster.png',
          mimeType: 'image/png',
          sizeBytes: smallPng.byteLength,
          etag: '"sha256:abc"',
        }),
        openAssetVersionFile: async () => ({
          status: 200,
          contentLength: smallPng.byteLength,
          metadata: { filename: 'poster.png', mimeType: 'image/png', etag: '"sha256:abc"' },
          body: (async function* () { yield smallPng; })(),
        }),
      } as never,
      getAuth: () => activeAuth as never,
    }),
  );

  // Unauthenticated -> 401
  const unauthRes = await aliasHost.request('/cloud-api/assets/a1/versions/v1/file?download=1');
  assert.equal(unauthRes.status, 401);

  // Missing assets:read scope -> 403
  activeAuth = { workspaceId: 'ws-1', userId: 'u-1', role: 'editor', scopes: ['projects:read'], authMode: 'session', authMethod: 'session_cookie', entry: 'web' };
  const noScopeRes = await aliasHost.request('/cloud-api/assets/a1/versions/v1/file?download=1');
  assert.equal(noScopeRes.status, 403);

  // Authorized GET & HEAD -> 200 attachment
  activeAuth = { workspaceId: 'ws-1', userId: 'u-1', role: 'editor', scopes: ['assets:read'], authMode: 'session', authMethod: 'session_cookie', entry: 'web' };
  const okGet = await aliasHost.request('/cloud-api/assets/a1/versions/v1/file?download=1');
  assert.equal(okGet.status, 200);
  assert.match(okGet.headers.get('content-disposition') ?? '', /^attachment;/);
  assert.deepEqual(Buffer.from(await okGet.arrayBuffer()), smallPng);

  const okHead = await aliasHost.request('/cloud-api/assets/a1/versions/v1/file?download=1', { method: 'HEAD' });
  assert.equal(okHead.status, 200);

  // Write routes are NOT exposed on the read-only /cloud-api/assets alias -> 404
  const postBlocked = await aliasHost.request('/cloud-api/assets/uploads/tickets', { method: 'POST' });
  assert.equal(postBlocked.status, 404);
  const deleteBlocked = await aliasHost.request('/cloud-api/assets/a1', { method: 'DELETE' });
  assert.equal(deleteBlocked.status, 404);

  // Unexpected internal errors return sanitized HTTP 500 without leaking raw error.message
  const errAliasHost = new Hono();
  errAliasHost.route(
    '/cloud-api/assets',
    createAssetReadAliasRoutes({
      assetService: {
        openAssetVersionFile: async () => {
          throw new Error('secret-s3-bucket-credentials-leaked');
        },
      } as never,
      getAuth: () => activeAuth as never,
    }),
  );
  const errRes = await errAliasHost.request('/cloud-api/assets/a1/versions/v1/file');
  assert.equal(errRes.status, 500);
  const errBody = await errRes.json() as { code: string; error: string };
  assert.equal(errBody.code, 'INTERNAL_ERROR');
  assert.equal(errBody.error, 'Unexpected asset error');
});

test('Feishu tenant token cache isolates credentials by workspace/owner/channel/secret and bypasses cache in testConnection (P0 A5)', async () => {
  clearFeishuTokenCache();
  try {
    const authCalls: Array<{ appId: string; appSecret: string }> = [];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/open-apis/auth/v3/tenant_access_token/internal')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { app_id: string; app_secret: string };
        authCalls.push({ appId: body.app_id, appSecret: body.app_secret });
        if (body.app_secret === 'secret-ws-a') {
          return Response.json({ code: 0, tenant_access_token: 'tok-ws-a', expire: 7200 });
        }
        if (body.app_secret === 'secret-ws-a-rotated') {
          return Response.json({ code: 0, tenant_access_token: 'tok-ws-a-rotated', expire: 7200 });
        }
        if (body.app_secret === 'secret-ws-b') {
          return Response.json({ code: 0, tenant_access_token: 'tok-ws-b', expire: 7200 });
        }
        return Response.json({ code: 10014, msg: 'invalid app_secret' }, { status: 400 });
      }
      if (u.includes('/open-apis/bot/v3/info')) {
        const auth = new Headers(init?.headers).get('authorization') ?? '';
        if (auth === 'Bearer tok-ws-a') {
          return Response.json({ code: 0, bot: { open_id: 'ou_bot_a', app_name: 'Workspace A Bot' } });
        }
        if (auth === 'Bearer tok-ws-b') {
          return Response.json({ code: 0, bot: { open_id: 'ou_bot_b', app_name: 'Workspace B Bot' } });
        }
        return Response.json({ code: 99991663, msg: 'invalid token' }, { status: 401 });
      }
      return Response.json({ code: 0 });
    }) as typeof fetch;

    const channelA = makeTestChannel({
      id: 'ch-a',
      workspaceId: 'ws-a',
      ownerId: 'owner-a',
      credentials: { appId: 'cli_shared_app', appSecret: 'secret-ws-a' },
    });

    // 1. Prime cache for Workspace A and confirm cache hit on identical identity + secret.
    assert.equal(await getFeishuTenantToken(channelA, fetchStub), 'tok-ws-a');
    assert.equal(await getFeishuTenantToken(channelA, fetchStub), 'tok-ws-a');
    assert.equal(authCalls.length, 1);

    // 2. Workspace B with the same appId + bogus secret MUST NOT hit Workspace A's cached token.
    const channelBBadSecret = makeTestChannel({
      id: 'ch-b',
      workspaceId: 'ws-b',
      ownerId: 'owner-b',
      credentials: { appId: 'cli_shared_app', appSecret: 'bogus-secret' },
    });
    await assert.rejects(() => getFeishuTenantToken(channelBBadSecret, fetchStub), /invalid app_secret/);
    assert.equal(authCalls.length, 2);

    // 3. Draft testConnection with same appId + bogus secret and missing workspace/owner/id MUST fail live and never leak Workspace A's bot identity.
    const draftBadSecret = makeTestChannel({
      id: '',
      workspaceId: '',
      ownerId: '',
      credentials: { appId: 'cli_shared_app', appSecret: 'bogus-secret' },
    });
    const draftBadRes = await feishuAdapter.testConnection(draftBadSecret, fetchStub);
    assert.equal(draftBadRes.ok, false);
    assert.equal(draftBadRes.botIdentity, undefined);
    assert.match(draftBadRes.error ?? '', /invalid app_secret/);
    assert.equal(authCalls.length, 3);

    // 4. Secret rotation on the same saved channel invalidates the old cache partition and fetches a fresh token.
    const channelARotated = makeTestChannel({
      id: 'ch-a',
      workspaceId: 'ws-a',
      ownerId: 'owner-a',
      credentials: { appId: 'cli_shared_app', appSecret: 'secret-ws-a-rotated' },
    });
    assert.equal(await getFeishuTenantToken(channelARotated, fetchStub), 'tok-ws-a-rotated');
    assert.equal(authCalls.length, 4);

    // 5. testConnection on already-cached channelA always bypasses cache and validates live against Feishu.
    const liveTestA = await feishuAdapter.testConnection(channelA, fetchStub);
    assert.equal(liveTestA.ok, true);
    assert.equal(liveTestA.botIdentity?.botName, 'Workspace A Bot');
    assert.equal(authCalls.length, 5, 'testConnection must bypass cached token and validate live');

    // 6. testConnection on a valid draft does NOT pollute tokenCache for subsequent token lookups.
    const draftValidB = makeTestChannel({
      id: 'draft-b',
      workspaceId: 'ws-b',
      ownerId: 'owner-b',
      credentials: { appId: 'cli_shared_app', appSecret: 'secret-ws-b' },
    });
    const liveTestB = await feishuAdapter.testConnection(draftValidB, fetchStub);
    assert.equal(liveTestB.ok, true);
    assert.equal(liveTestB.botIdentity?.botName, 'Workspace B Bot');
    assert.equal(authCalls.length, 6);

    assert.equal(await getFeishuTenantToken(draftValidB, fetchStub), 'tok-ws-b');
    assert.equal(authCalls.length, 7, 'testConnection must not populate tokenCache from drafts');
  } finally {
    clearFeishuTokenCache();
  }
});

test('Feishu delivers MP4 as msg_type=media and OPUS as msg_type=audio, logs errors, and degrades to stream file fallback', async () => {
  clearFeishuTokenCache();
  const feishuChannel = makeTestChannel({
    id: 'ch-media-delivery',
    credentials: { appId: 'cli_media', appSecret: 'sec_media_test' },
  });

  // 1. Happy path: MP4 (with and without cover), OPUS, MP3, PDF, and WebM-with-opus-codec
  const uploadedForms: Array<{ fileType: string; fileName: string; duration: string | null }> = [];
  const uploadedImageNames: string[] = [];
  const sentMessages: Array<{ url: string; body: Record<string, unknown> }> = [];
  let fileSeq = 0;

  const happyFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/tenant_access_token/')) {
      return Response.json({ code: 0, tenant_access_token: 'tok-media-1', expire: 7200 });
    }
    if (u.includes('/im/v1/images')) {
      const form = init?.body as FormData;
      const img = form.get('image') as File;
      uploadedImageNames.push(img.name);
      return Response.json({ code: 0, data: { image_key: `img_cover_${uploadedImageNames.length}` } });
    }
    if (u.includes('/im/v1/files')) {
      const form = init?.body as FormData;
      const fileType = String(form.get('file_type') ?? '');
      const fileName = String(form.get('file_name') ?? '');
      const duration = form.get('duration') === null ? null : String(form.get('duration'));
      uploadedForms.push({ fileType, fileName, duration });
      fileSeq += 1;
      return Response.json({ code: 0, data: { file_key: `fk_${fileType}_${fileSeq}` } });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    sentMessages.push({ url: u, body });
    return Response.json({ code: 0, data: { message_id: `om_ok_${sentMessages.length}` } });
  }) as typeof fetch;

  try {
    await feishuAdapter.sendMessage(
      feishuChannel,
      {
        chatId: 'oc_media_1',
        threadId: 'omt_media_thread',
        replyToMessageId: 'om_user_media',
        title: 'Media Bundle Ready',
        cardTone: 'done',
        text: 'Video and audio deliverables are attached.',
        media: [
          {
            kind: 'video',
            filename: 'promo.mp4',
            mimeType: 'video/mp4',
            bytes: Buffer.from('mp4-with-cover'),
            durationMs: 15_000,
            coverImageBytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
            coverImageMimeType: 'image/jpeg',
          },
          {
            kind: 'video',
            filename: 'raw-clip',
            mimeType: 'video/mp4',
            bytes: Buffer.from('mp4-no-cover'),
          },
          {
            kind: 'audio',
            filename: 'chime.opus',
            mimeType: 'audio/opus',
            bytes: Buffer.from('opus-bytes'),
            durationMs: 3_200,
          },
          {
            kind: 'audio',
            filename: 'voiceover.mp3',
            mimeType: 'audio/mpeg',
            bytes: Buffer.from('mp3-bytes'),
          },
          {
            kind: 'file',
            filename: 'report.pdf',
            mimeType: 'application/pdf',
            bytes: Buffer.from('pdf-bytes'),
          },
          {
            kind: 'video',
            filename: 'capture.webm',
            mimeType: 'video/webm; codecs="vp9, opus"',
            bytes: Buffer.from('webm-bytes'),
          },
        ],
      },
      happyFetch,
    );

    assert.deepEqual(uploadedForms, [
      { fileType: 'mp4', fileName: 'promo.mp4', duration: '15000' },
      { fileType: 'mp4', fileName: 'raw-clip.mp4', duration: null },
      { fileType: 'opus', fileName: 'chime.opus', duration: '3200' },
      { fileType: 'stream', fileName: 'voiceover.mp3', duration: null },
      { fileType: 'pdf', fileName: 'report.pdf', duration: null },
      { fileType: 'stream', fileName: 'capture.webm', duration: null },
    ]);

    const followUps = sentMessages.filter((m) => m.body.msg_type !== 'interactive');
    assert.equal(followUps.length, 6);
    assert.equal(followUps[0]!.body.msg_type, 'media');
    assert.deepEqual(JSON.parse(String(followUps[0]!.body.content)), {
      file_key: 'fk_mp4_1',
      image_key: 'img_cover_1',
    });
    assert.equal(followUps[0]!.body.reply_in_thread, true);

    assert.equal(followUps[1]!.body.msg_type, 'media');
    assert.deepEqual(JSON.parse(String(followUps[1]!.body.content)), {
      file_key: 'fk_mp4_2',
    });

    assert.equal(followUps[2]!.body.msg_type, 'audio');
    assert.deepEqual(JSON.parse(String(followUps[2]!.body.content)), {
      file_key: 'fk_opus_3',
    });
    assert.equal(followUps[2]!.body.reply_in_thread, true);

    assert.equal(followUps[3]!.body.msg_type, 'file');
    assert.deepEqual(JSON.parse(String(followUps[3]!.body.content)), { file_key: 'fk_stream_4' });

    assert.equal(followUps[4]!.body.msg_type, 'file');
    assert.deepEqual(JSON.parse(String(followUps[4]!.body.content)), { file_key: 'fk_pdf_5' });

    assert.equal(followUps[5]!.body.msg_type, 'file');
    assert.deepEqual(JSON.parse(String(followUps[5]!.body.content)), { file_key: 'fk_stream_6' });

    // 2. Send rejection on media/audio logs warning, re-uploads as file_type=stream, and sends msg_type=file with the fresh stream key
    const fallbackUploads: Array<{ fileType: string; fileName: string }> = [];
    const fallbackMsgs: Array<{ msgType: string; content: Record<string, unknown> }> = [];
    const warnCalls: unknown[][] = [];
    const origWarn = console.warn;
    let fbSeq = 0;
    console.warn = (...args: unknown[]) => {
      warnCalls.push(args);
    };
    try {
      const rejectMediaFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/tenant_access_token/')) {
          return Response.json({ code: 0, tenant_access_token: 'tok-media-1', expire: 7200 });
        }
        if (u.includes('/im/v1/files')) {
          const form = init?.body as FormData;
          const fileType = String(form.get('file_type') ?? '');
          const fileName = String(form.get('file_name') ?? '');
          fallbackUploads.push({ fileType, fileName });
          fbSeq += 1;
          return Response.json({ code: 0, data: { file_key: `fb_${fileType}_${fbSeq}` } });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { msg_type: string; content: string };
        if (body.msg_type === 'interactive') {
          return Response.json({ code: 0, data: { message_id: 'om_card_fb' } });
        }
        const parsedContent = JSON.parse(body.content) as Record<string, unknown>;
        fallbackMsgs.push({ msgType: body.msg_type, content: parsedContent });
        if (body.msg_type === 'media') {
          return Response.json({ code: 230055, msg: 'media rejected' }, { status: 400 });
        }
        if (body.msg_type === 'audio') {
          return Response.json({ code: 230001, msg: 'audio rejected' }, { status: 200 });
        }
        return Response.json({ code: 0, data: { message_id: 'om_fb_ok' } });
      }) as typeof fetch;

      await feishuAdapter.sendMessage(
        feishuChannel,
        {
          chatId: 'oc_media_fb',
          title: 'Fallback Test',
          cardTone: 'done',
          text: 'Testing fallback.',
          media: [
            { kind: 'video', filename: 'promo.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-bytes') },
            { kind: 'audio', filename: 'voice.opus', mimeType: 'audio/opus', bytes: Buffer.from('opus-bytes') },
          ],
        },
        rejectMediaFetch,
      );
    } finally {
      console.warn = origWarn;
    }

    assert.deepEqual(fallbackUploads, [
      { fileType: 'mp4', fileName: 'promo.mp4' },
      { fileType: 'opus', fileName: 'voice.opus' },
      { fileType: 'stream', fileName: 'promo.mp4' },
      { fileType: 'stream', fileName: 'voice.opus' },
    ]);
    assert.deepEqual(fallbackMsgs, [
      { msgType: 'media', content: { file_key: 'fb_mp4_1' } },
      { msgType: 'file', content: { file_key: 'fb_stream_3' } },
      { msgType: 'audio', content: { file_key: 'fb_opus_2' } },
      { msgType: 'file', content: { file_key: 'fb_stream_4' } },
    ]);
    assert.ok(
      warnCalls.length >= 2,
      `Expected warning logs on failed media/audio delivery, got ${warnCalls.length}`,
    );

    // 3. Primary upload failure for opus/mp4 falls back to stream upload and delivers as msg_type=file; 403 auth error fails fast without stream retry
    const uploadFallbackCalls: Array<{ fileType: string; fileName: string }> = [];
    const uploadFallbackSends: Array<{ msgType: string; content: Record<string, unknown> }> = [];
    const warnCalls2: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnCalls2.push(args);
    };
    try {
      const uploadFailFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/tenant_access_token/')) {
          return Response.json({ code: 0, tenant_access_token: 'tok-media-1', expire: 7200 });
        }
        if (u.includes('/im/v1/files')) {
          const form = init?.body as FormData;
          const fileType = String(form.get('file_type') ?? '');
          const fileName = String(form.get('file_name') ?? '');
          uploadFallbackCalls.push({ fileType, fileName });
          if (fileType === 'opus') {
            return Response.json({ code: 234001, msg: 'invalid opus payload' }, { status: 400 });
          }
          if (fileType === 'mp4') {
            return Response.json({ code: 99991672, msg: 'forbidden' }, { status: 403 });
          }
          return Response.json({ code: 0, data: { file_key: `fk_upfb_${uploadFallbackCalls.length}` } });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { msg_type: string; content: string };
        if (body.msg_type === 'interactive') {
          return Response.json({ code: 0, data: { message_id: 'om_card_upfb' } });
        }
        uploadFallbackSends.push({ msgType: body.msg_type, content: JSON.parse(body.content) as Record<string, unknown> });
        return Response.json({ code: 0, data: { message_id: 'om_upfb_ok' } });
      }) as typeof fetch;

      await feishuAdapter.sendMessage(
        feishuChannel,
        {
          chatId: 'oc_media_upfb',
          title: 'Upload Fallback Test',
          cardTone: 'done',
          text: 'Testing upload fallback.',
          media: [
            { kind: 'audio', filename: 'broken.opus', mimeType: 'audio/opus', bytes: Buffer.from('not-real-opus') },
            { kind: 'video', filename: 'denied.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-403') },
          ],
        },
        uploadFailFetch,
      );
    } finally {
      console.warn = origWarn;
    }

    assert.deepEqual(uploadFallbackCalls, [
      { fileType: 'opus', fileName: 'broken.opus' },
      { fileType: 'stream', fileName: 'broken.opus' },
      { fileType: 'mp4', fileName: 'denied.mp4' },
    ]);
    assert.deepEqual(uploadFallbackSends, [
      { msgType: 'file', content: { file_key: 'fk_upfb_2' } },
    ]);
    assert.ok(warnCalls2.length >= 2);

    // 3b. HTTP 400 Feishu scope/target errors, 5xx errors, and network throws must NOT trigger duplicate stream re-uploads;
    //     extensionless MP4 stream fallback preserves `.mp4` suffix and `.ogg` opus normalizes to non-empty stem.
    const guardUploads: Array<{ fileType: string; fileName: string }> = [];
    const guardSends: Array<{ msgType: string }> = [];
    const warnCalls3: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnCalls3.push(args);
    };
    try {
      let guardSendIdx = 0;
      const guardFetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/tenant_access_token/')) {
          return Response.json({ code: 0, tenant_access_token: 'tok-media-1', expire: 7200 });
        }
        if (u.includes('/im/v1/files')) {
          const form = init?.body as FormData;
          const fileType = String(form.get('file_type') ?? '');
          const fileName = String(form.get('file_name') ?? '');
          guardUploads.push({ fileType, fileName });
          if (fileName === 'scope-400.mp4') {
            return Response.json({ code: 99991672, msg: 'missing scope' }, { status: 400 });
          }
          return Response.json({ code: 0, data: { file_key: `fk_guard_${guardUploads.length}` } });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as { msg_type: string };
        if (body.msg_type === 'interactive') {
          return Response.json({ code: 0, data: { message_id: 'om_card_guard' } });
        }
        guardSends.push({ msgType: body.msg_type });
        guardSendIdx += 1;
        if (guardSendIdx === 1) {
          throw new Error('socket hang up');
        }
        if (guardSendIdx === 2) {
          return Response.json({ code: 500, msg: 'upstream unavailable' }, { status: 503 });
        }
        if (guardSendIdx === 3) {
          return Response.json({ code: 230055, msg: 'format rejected' }, { status: 400 });
        }
        return Response.json({ code: 0, data: { message_id: 'om_guard_ok' } });
      }) as typeof fetch;

      await feishuAdapter.sendMessage(
        feishuChannel,
        {
          chatId: 'oc_media_guard',
          title: 'Fallback Guard Test',
          cardTone: 'done',
          text: 'Guard checks.',
          media: [
            { kind: 'video', filename: 'scope-400.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-scope') },
            { kind: 'video', filename: 'net-err.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-net') },
            { kind: 'video', filename: 'srv-503.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-503') },
            { kind: 'video', filename: 'no-ext-video', mimeType: 'video/mp4', bytes: Buffer.from('mp4-noext') },
            { kind: 'audio', filename: '.ogg', mimeType: 'audio/ogg; codecs=opus', bytes: Buffer.from('ogg-opus') },
          ],
        },
        guardFetch,
      );
    } finally {
      console.warn = origWarn;
    }

    assert.deepEqual(guardUploads, [
      { fileType: 'mp4', fileName: 'scope-400.mp4' },
      { fileType: 'mp4', fileName: 'net-err.mp4' },
      { fileType: 'mp4', fileName: 'srv-503.mp4' },
      { fileType: 'mp4', fileName: 'no-ext-video.mp4' },
      { fileType: 'opus', fileName: 'audio.opus' },
      { fileType: 'stream', fileName: 'no-ext-video.mp4' },
    ]);
    assert.deepEqual(guardSends, [
      { msgType: 'media' }, // net-err -> threw, NO stream fallback
      { msgType: 'media' }, // srv-503 -> 503, NO stream fallback
      { msgType: 'media' }, // no-ext-video -> 230055 -> falls back to stream file
      { msgType: 'file' },  // no-ext-video stream fallback succeeded
      { msgType: 'audio' }, // .ogg normalized to audio.opus succeeded
    ]);
    assert.ok(warnCalls3.length >= 4);

    // 4. updateMessage path preserves receiveIdType=open_id and delivers MP4/OPUS with native msg_types
    const patchFollowUpCalls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    const patchFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('/tenant_access_token/')) {
        return Response.json({ code: 0, tenant_access_token: 'tok-media-1', expire: 7200 });
      }
      if (u.includes('/im/v1/files')) {
        const form = init?.body as FormData;
        const ft = String(form.get('file_type') ?? '');
        return Response.json({ code: 0, data: { file_key: `fk_patch_${ft}` } });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      patchFollowUpCalls.push({ url: u, method: init?.method ?? 'GET', body });
      return Response.json({ code: 0, data: { message_id: 'om_patch_follow' } });
    }) as typeof fetch;

    await feishuAdapter.updateMessage!(
      feishuChannel,
      'om_existing_card',
      {
        chatId: 'ou_user_open_id',
        title: 'Updated Card',
        cardTone: 'done',
        text: 'Video done.',
        contextMeta: { receiveIdType: 'open_id' },
        media: [
          { kind: 'video', filename: 'final.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-final') },
          { kind: 'audio', filename: 'voice.opus', mimeType: 'audio/opus', bytes: Buffer.from('opus-final') },
        ],
      },
      patchFetch,
    );

    const postCalls = patchFollowUpCalls.filter((c) => c.method === 'POST');
    assert.equal(postCalls.length, 2);
    assert.ok(postCalls[0]!.url.includes('receive_id_type=open_id'));
    assert.equal(postCalls[0]!.body.msg_type, 'media');
    assert.equal(postCalls[1]!.body.msg_type, 'audio');
  } finally {
    clearFeishuTokenCache();
  }
});

test('Cloud channel runner attaches cached video thumbnail cover and durationMs to outbound media items', async () => {
  const mp4Bytes = Buffer.from('00000018667479706d703432', 'hex');
  const thumbJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const thumbRequests: Array<{ assetId: string; spec?: string; enqueueOnMiss?: boolean }> = [];

  const { channelRunner } = createCloudChannelAdapters({
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: { findMembership: async () => ({ role: 'editor' } as never) },
    authMode: 'session',
    assets: {
      openAssetVersionFile: async (_actor, ref) => ({
        metadata: {
          filename: ref.assetId === 'vid-1' ? 'promo.mp4' : 'no-thumb.mp4',
          mimeType: 'video/mp4',
        } as never,
        status: 200,
        contentLength: mp4Bytes.byteLength,
        body: (async function* () { yield mp4Bytes; })(),
      }),
      openAssetThumbnail: async (_actor, ref, opts) => {
        thumbRequests.push({ assetId: ref.assetId, spec: opts?.spec, enqueueOnMiss: opts?.enqueueOnMiss });
        if (ref.assetId === 'vid-2') {
          throw new CloudError('NOT_FOUND', 'Thumbnail not ready', { status: 404 });
        }
        return {
          contentType: 'image/jpeg',
          contentLength: thumbJpeg.byteLength,
          etag: '"thumb-vid-1"',
          cached: true,
          body: (async function* () { yield thumbJpeg; })(),
        };
      },
    },
    publishApprovals: { require: async () => null },
    appOrigin: 'https://studio.example.test',
  });

  const media = await resolveMediaForReply(
    {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: channelRunner,
      publicOrigin: 'https://studio.example.test',
    },
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-vid-1',
    [
      {
        id: 'art-vid-1',
        kind: 'asset-video',
        title: 'Promo Video',
        assetId: 'vid-1',
        versionId: 'v1',
        durationSec: 15.4,
      },
      {
        id: 'art-vid-2',
        kind: 'motion-export',
        title: 'Export Without Thumb',
        assetId: 'vid-2',
        versionId: 'v1',
      },
    ],
  );

  assert.equal(media.length, 2);
  assert.equal(media[0]!.kind, 'video');
  assert.equal(media[0]!.durationMs, 15_400);
  assert.deepEqual(media[0]!.coverImageBytes, thumbJpeg);
  assert.equal(media[0]!.coverImageMimeType, 'image/jpeg');
  assert.equal(media[1]!.kind, 'video');
  assert.equal(media[1]!.coverImageBytes, undefined);
  let oversizedThumbDestroyed = false;
  let oversizedThumbRead = false;
  const { channelRunner: coverCapRunner } = createCloudChannelAdapters({
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: { findMembership: async () => ({ role: 'editor' } as never) },
    authMode: 'session',
    assets: {
      openAssetVersionFile: async () => ({
        metadata: { filename: 'big-cover.mp4', mimeType: 'video/mp4' } as never,
        status: 200,
        contentLength: mp4Bytes.byteLength,
        body: (async function* () { yield mp4Bytes; })(),
      }),
      openAssetThumbnail: async () => {
        const body = Object.assign(
          (async function* () {
            oversizedThumbRead = true;
            yield Buffer.alloc(16);
          })(),
          {
            destroy() {
              oversizedThumbDestroyed = true;
            },
          },
        );
        return {
          contentType: 'image/jpeg',
          contentLength: 3 * 1024 * 1024,
          etag: '"thumb-too-big"',
          cached: true,
          body,
        };
      },
    },
    publishApprovals: { require: async () => null },
    appOrigin: 'https://studio.example.test',
  });
  const bigCoverMedia = await resolveMediaForReply(
    {
      store: {} as ChannelStorePort,
      coordinator: createLocalChannelCoordinator(),
      runner: coverCapRunner,
      publicOrigin: 'https://studio.example.test',
    },
    { workspaceId: 'ws-1', ownerId: 'u-1' },
    'chat-vid-big-cover',
    [{ id: 'art-vid-big-cover', kind: 'file', title: 'Big Cover Video', assetId: 'vid-big', versionId: 'v1' }],
  );
  assert.equal(bigCoverMedia.length, 1);
  assert.equal(bigCoverMedia[0]!.kind, 'video');
  assert.equal(bigCoverMedia[0]!.coverImageBytes, undefined);
  assert.equal(oversizedThumbDestroyed, true, 'Oversized video thumbnail stream must be destroyed without reading chunks');
  assert.equal(oversizedThumbRead, false);

  assert.deepEqual(thumbRequests, [
    { assetId: 'vid-1', spec: 'w320', enqueueOnMiss: false },
    { assetId: 'vid-2', spec: 'w320', enqueueOnMiss: false },
  ]);
});

test('Feishu protocol simulator enforces ErrCode 230055 on file_type/msg_type mismatch and accepts native MP4/OPUS delivery', async () => {
  clearFeishuTokenCache();
  const sim = await createFeishuSimulator();
  try {
    const routedFetch = sim.createRoutedFetch();
    const channel = makeTestChannel({
      id: 'ch-sim-230055',
      credentials: { appId: 'cli_sim_230055', appSecret: 'sec_sim_230055' },
    });

    await feishuAdapter.sendMessage(
      channel,
      {
        chatId: 'oc_sim_media',
        title: 'Simulator Media Check',
        cardTone: 'done',
        text: 'MP4 + OPUS + PDF bundle',
        media: [
          { kind: 'video', filename: 'spot.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-sim-bytes'), durationMs: 5000 },
          { kind: 'audio', filename: 'clip.opus', mimeType: 'audio/opus', bytes: Buffer.from('opus-sim-bytes'), durationMs: 2000 },
          { kind: 'file', filename: 'brief.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf-sim-bytes') },
        ],
      },
      routedFetch,
    );

    const msgCalls = sim
      .getApiCalls()
      .filter((c) => c.method === 'POST' && c.path === '/open-apis/im/v1/messages');
    assert.equal(msgCalls.length, 4);
    assert.ok(msgCalls.every((c) => c.statusCode === 200));
    const msgTypes = msgCalls.map((c) => (c.body as { msg_type?: string }).msg_type);
    assert.deepEqual(msgTypes, ['interactive', 'media', 'audio', 'file']);

    // Verify simulator itself rejects sending an mp4 file_key with msg_type='file' (ErrCode 230055)
    const mediaCallBody = msgCalls[1]!.body as { content: string };
    const mp4FileKey = (JSON.parse(mediaCallBody.content) as { file_key: string }).file_key;
    const mismatchRes = await routedFetch(`${feishuBaseUrl()}/open-apis/im/v1/messages?receive_id_type=chat_id`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t-sim-feishu-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        receive_id: 'oc_sim_media',
        msg_type: 'file',
        content: JSON.stringify({ file_key: mp4FileKey }),
      }),
    });
    assert.equal(mismatchRes.status, 400);
    const mismatchJson = (await mismatchRes.json()) as { code?: number };
    assert.equal(mismatchJson.code, 230055);
  } finally {
    clearFeishuTokenCache();
    await sim.close();
  }
});

}
