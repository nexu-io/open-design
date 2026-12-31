import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeChannelConfig,
  type ChannelPairingRecord,
  type ChannelSessionRecord,
} from '../../shared/channels.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import type {
  ChannelAdapter,
  ChannelDeployPort,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';

function makeChannel(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  return {
    id: 'ch-p0-auth-1',
    workspaceId: 'ws-p0-1',
    ownerId: 'owner-user-1',
    platform: 'feishu',
    name: 'Auth Test Bot',
    enabled: true,
    transport: 'feishu_ws',
    status: 'connected',
    lastError: null,
    lastConnectedAt: now,
    lastEventAt: null,
    botIdentity: { botId: 'bot-p0-1', botName: 'OdiTest' },
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open',
      allowedSenders: ['owner_1'],
      collaboratorSenders: [],
      allowWebDeploy: true,
    }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: 'enc',
    credentials: { appId: 'cli_p0', appSecret: 'sec_p0' },
    webhookSecretHash: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMemoryStore(channels: DecryptedChannel[], initialSessions: ChannelSessionRecord[] = []): {
  store: ChannelStorePort;
  pairings: ChannelPairingRecord[];
} {
  const channelMap = new Map(channels.map((ch) => [ch.id, ch]));
  const sessionMap = new Map(initialSessions.map((s) => [`${s.channelId}:${s.externalThreadKey}`, s]));
  const pairings: ChannelPairingRecord[] = [];
  let seq = 0;

  const store: ChannelStorePort = {
    listByOwner: async (owner) => [...channelMap.values()].filter((c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId),
    getByOwner: async (owner, id) => {
      const c = channelMap.get(id);
      return c && c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId ? c : null;
    },
    getByIdPublic: async (id) => channelMap.get(id) ?? null,
    listEnabledPersistent: async () => [...channelMap.values()].filter((c) => c.enabled),
    create: async (input) => {
      const ch = makeChannel(input);
      channelMap.set(ch.id, ch);
      return ch;
    },
    update: async (_owner, id, patch) => {
      const prev = channelMap.get(id);
      if (!prev) return null;
      const next: DecryptedChannel = { ...prev, ...patch, config: patch.config ?? prev.config };
      channelMap.set(id, next);
      return next;
    },
    updateRuntimeState: async () => {},
    delete: async (_owner, id) => channelMap.delete(id),
    getSession: async (channelId, threadKey) => sessionMap.get(`${channelId}:${threadKey}`) ?? null,
    upsertSession: async (input) => {
      const now = new Date().toISOString();
      const rec: ChannelSessionRecord = {
        channelId: input.channelId,
        externalThreadKey: input.externalThreadKey,
        externalChatId: input.externalChatId,
        externalSenderId: input.externalSenderId,
        externalSenderName: input.externalSenderName ?? null,
        superAgentChatId: input.superAgentChatId,
        contextMeta: input.contextMeta ?? null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      sessionMap.set(`${input.channelId}:${input.externalThreadKey}`, rec);
      return rec;
    },
    deleteSession: async (channelId, threadKey) => {
      sessionMap.delete(`${channelId}:${threadKey}`);
    },
    listSessions: async (channelId) => [...sessionMap.values()].filter((s) => s.channelId === channelId),
    listPairings: async (channelId) => pairings.filter((p) => p.channelId === channelId),
    findPendingPairingBySender: async (channelId, senderId) =>
      pairings.find((p) => p.channelId === channelId && p.externalSenderId === senderId && p.status === 'pending') ?? null,
    findPairingByCode: async (channelId, code) =>
      pairings.find((p) => p.channelId === channelId && p.code === code) ?? null,
    findPairingById: async (channelId, pairingId) =>
      pairings.find((p) => p.channelId === channelId && p.id === pairingId) ?? null,
    createPairing: async (input) => {
      seq += 1;
      const now = new Date().toISOString();
      const rec: ChannelPairingRecord = {
        id: `pair-${seq}`,
        channelId: input.channelId,
        kind: input.kind,
        code: input.code,
        externalSenderId: input.externalSenderId ?? null,
        externalSenderName: input.externalSenderName ?? null,
        role: input.role ?? 'collaborator',
        status: 'pending',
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
      return found;
    },
    recordMessage: async (input) => ({
      id: `msg-${++seq}`,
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
  return { store, pairings };
}

function makeCaptureAdapter(sent: OutboundChannelMessage[]): ChannelAdapter {
  return {
    platform: 'feishu',
    testConnection: async () => ({ ok: true }),
    sendMessage: async (_ch, msg) => {
      sent.push(msg);
      return { messageId: `om-${sent.length}` };
    },
  };
}

test('A1: /invite and /deploy publish|stop require positive bound owner identity on open channels', async () => {
  const openChannel = makeChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open',
      ownerSenderId: 'owner_1',
      allowedSenders: ['owner_1'],
      collaboratorSenders: [],
      allowWebDeploy: true,
    }),
  });
  const now = new Date().toISOString();
  const { store, pairings } = makeMemoryStore([openChannel], [{
    channelId: openChannel.id,
    externalThreadKey: 'oc_open_1',
    externalChatId: 'oc_open_1',
    externalSenderId: 'owner_1',
    externalSenderName: 'Owner',
    superAgentChatId: 'chat-game-1',
    contextMeta: null,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  }]);

  const deployCalls: Array<{ action: 'publish' | 'stop' | 'status'; projectId: string }> = [];
  const deploy: ChannelDeployPort = {
    publishProject: async (_owner, input) => {
      deployCalls.push({ action: 'publish', projectId: input.projectId });
      return {
        status: 'approval_required',
        targetKind: input.targetKind,
        projectId: input.projectId,
        approvalUrl: 'https://cloud.example.test/approve/pub',
        message: 'Confirm publish in browser.',
      };
    },
    stopPublication: async (_owner, input) => {
      deployCalls.push({ action: 'stop', projectId: input.projectId });
      return {
        status: 'approval_required',
        targetKind: input.targetKind,
        projectId: input.projectId,
        approvalUrl: 'https://cloud.example.test/approve/stop',
        message: 'Confirm stop in browser.',
      };
    },
    getPublicationStatus: async (_owner, input) => {
      deployCalls.push({ action: 'status', projectId: input.projectId });
      return {
        status: 'published',
        url: 'https://play.example.test/game-1',
        targetKind: input.targetKind,
        projectId: input.projectId,
      };
    },
  };

  const runner: ChannelSuperAgentRunner = {
    runTurn: async () => ({ chatId: 'chat-game-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
    stopTurn: async () => {},
    answerApproval: async () => ({ chatId: 'chat-game-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
    getChat: async (_owner, chatId) => ({
      chatId,
      state: 'idle',
      assistantText: 'Ready',
      artifacts: [{ id: 'art-1', kind: 'game-project', title: 'Arcade', projectId: 'proj-game-1' }],
      approvals: [],
    }),
  };

  const sent: OutboundChannelMessage[] = [];
  const adapter = makeCaptureAdapter(sent);
  const router = createChannelRouter({
    store,
    coordinator: createLocalChannelCoordinator(),
    runner,
    deploy,
    publicOrigin: 'https://cloud.example.test',
  });

  const makeEvt = (eventId: string, senderId: string, text: string): InboundChannelEvent => ({
    channelId: openChannel.id,
    platform: 'feishu',
    eventId,
    chatId: 'oc_open_1',
    threadKey: 'oc_open_1',
    senderId,
    chatType: 'dm',
    isMentioned: true,
    text,
  });

  // 1. Outsider on an open channel cannot mint /invite or run /deploy publish|stop.
  for (const [idx, text] of ['/invite', '/deploy', '/deploy publish', '/deploy stop'].entries()) {
    const res = await router.handleInbound(openChannel, makeEvt(`ev-outsider-${idx}`, 'stranger_9', text), {
      dryRun: false,
      adapter,
    });
    assert.equal(res.handled, false, `Outsider must be rejected for ${text}`);
    assert.equal(res.ignoredReason, 'forbidden', `Outsider must get forbidden for ${text}`);
  }
  assert.equal(pairings.length, 0, 'Outsider must not create any invite pairing');
  assert.equal(deployCalls.length, 0, 'Outsider must not invoke publish or stop');

  // 2. Read-only /deploy status remains allowed for outsiders on open channels.
  const outsiderStatus = await router.handleInbound(openChannel, makeEvt('ev-outsider-status', 'stranger_9', '/deploy status'), {
    dryRun: false,
    adapter,
  });
  assert.equal(outsiderStatus.handled, true);
  assert.deepEqual(deployCalls, [{ action: 'status', projectId: 'proj-game-1' }]);

  // 3. Bound owner on the same open channel succeeds for /invite, /deploy publish, and /deploy stop.
  const ownerInvite = await router.handleInbound(openChannel, makeEvt('ev-owner-invite', 'owner_1', '/invite'), {
    dryRun: false,
    adapter,
  });
  assert.equal(ownerInvite.handled, true);
  assert.equal(pairings.length, 1);
  assert.equal(pairings[0]!.kind, 'collaborator_invite');

  const ownerPublish = await router.handleInbound(openChannel, makeEvt('ev-owner-pub', 'owner_1', '/deploy publish'), {
    dryRun: false,
    adapter,
  });
  assert.equal(ownerPublish.handled, true);

  const ownerStop = await router.handleInbound(openChannel, makeEvt('ev-owner-stop', 'owner_1', '/deploy stop'), {
    dryRun: false,
    adapter,
  });
  assert.equal(ownerStop.handled, true);
  assert.deepEqual(deployCalls, [
    { action: 'status', projectId: 'proj-game-1' },
    { action: 'publish', projectId: 'proj-game-1' },
    { action: 'stop', projectId: 'proj-game-1' },
  ]);

  // 4. Open channel with zero bound owners rejects everyone for privileged commands, while dryRun preview still works.
  const unboundOpen = makeChannel({
    id: 'ch-unbound-open',
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'open',
      allowedSenders: [],
      collaboratorSenders: [],
      allowWebDeploy: true,
    }),
  });
  const unboundInvite = await router.handleInbound(unboundOpen, {
    ...makeEvt('ev-unbound-invite', 'stranger_9', '/invite'),
    channelId: unboundOpen.id,
  }, { dryRun: false, adapter });
  assert.equal(unboundInvite.handled, false);
  assert.equal(unboundInvite.ignoredReason, 'forbidden');

  const dryInvite = await router.handleInbound(unboundOpen, {
    ...makeEvt('ev-dry-invite', 'simulate-user', '/invite'),
    channelId: unboundOpen.id,
  }, { dryRun: true, adapter });
  assert.equal(dryInvite.handled, true);
  assert.equal(pairings.length, 1, 'Dry-run must not mutate pairings');

  // 5. Collaborator on allowlist channel is still rejected for /invite and /deploy publish|stop.
  const collabChannel = makeChannel({
    id: 'ch-collab-check',
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner_1', 'collab_2'],
      collaboratorSenders: ['collab_2'],
      allowWebDeploy: true,
    }),
  });
  const collabInvite = await router.handleInbound(collabChannel, {
    ...makeEvt('ev-collab-invite', 'collab_2', '/invite'),
    channelId: collabChannel.id,
  }, { dryRun: false, adapter });
  assert.equal(collabInvite.handled, false);
  assert.equal(collabInvite.ignoredReason, 'forbidden');

  const collabDeploy = await router.handleInbound(collabChannel, {
    ...makeEvt('ev-collab-deploy', 'collab_2', '/deploy stop game proj-game-1'),
    channelId: collabChannel.id,
  }, { dryRun: false, adapter });
  assert.equal(collabDeploy.handled, false);
  assert.equal(collabDeploy.ignoredReason, 'forbidden');
});

test('A2: default channel config enables requireDeployApproval and cloud deploy always enforces browser consent', async () => {
  // 1. Default config for every cloud platform requires deploy approval.
  for (const platform of ['feishu', 'discord', 'slack'] as const) {
    assert.equal(
      normalizeChannelConfig(platform, {}).requireDeployApproval,
      true,
      `Expected ${platform} default requireDeployApproval to be true`,
    );
  }

  // 2. Cloud deploy adapter unconditionally invokes publishApprovals.require even when input.requireApproval is false.
  const approvalRequests: Array<{ action: 'deploy' | 'unpublish'; project: string; kind: string; mode: string; channel?: string }> = [];
  const publicationChanges: Array<{ projectId: string; action: 'publish' | 'stop' }> = [];
  let requireConsent = true;

  const { channelDeploy } = createCloudChannelAdapters({
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    resolveChannelSession: () => undefined,
    resolveTrackingActor: async () => undefined,
    authStore: {
      findMembership: async () => ({
        role: 'owner',
        user: { id: 'owner-user-1', oidcSub: 'oidc:owner' },
        workspace: { id: 'ws-p0-1', externalWorkspaceId: 'ext-ws-1' },
      }) as never,
    },
    authMode: 'oidc',
    assets: { openAssetVersionFile: async () => { throw new Error('unused'); } },
    publishApprovals: {
      require: async (origin, input) => {
        approvalRequests.push({
          action: input.action,
          project: input.project,
          kind: input.kind,
          mode: input.parameters.mode ?? '',
          channel: input.parameters.channel,
        });
        if (!requireConsent) return null;
        return {
          approvalUrl: `${origin}/approve/${input.action}/${input.project}`,
          message: `Browser approval required for ${input.action}`,
        };
      },
    },
    appOrigin: 'https://cloud.example.test',
    publication: {
      change: async (_actor, projectId, action) => {
        publicationChanges.push({ projectId, action });
        return { publication: { status: action === 'publish' ? 'published' : 'stopped', url: `https://play.example.test/${projectId}` } };
      },
      status: async () => ({ active: { status: 'published', url: 'https://play.example.test/proj-1' } }),
    },
  });

  const owner = { workspaceId: 'ws-p0-1', ownerId: 'owner-user-1' };

  // Legacy config passing requireApproval: false still enforces browser consent for publish and stop.
  const legacyPublish = await channelDeploy.publishProject(owner, {
    targetKind: 'game',
    projectId: 'proj-legacy-1',
    requireApproval: false,
    channelPlatform: 'feishu',
  });
  assert.equal(legacyPublish.status, 'approval_required');
  assert.equal(legacyPublish.approvalUrl, 'https://cloud.example.test/approve/deploy/proj-legacy-1');

  const legacyStop = await channelDeploy.stopPublication(owner, {
    targetKind: 'game',
    projectId: 'proj-legacy-1',
    requireApproval: false,
    channelPlatform: 'feishu',
  });
  assert.equal(legacyStop.status, 'approval_required');
  assert.equal(legacyStop.approvalUrl, 'https://cloud.example.test/approve/unpublish/proj-legacy-1');
  assert.equal(publicationChanges.length, 0, 'publication.change must never run before browser approval');
  assert.deepEqual(approvalRequests, [
    { action: 'deploy', project: 'proj-legacy-1', kind: 'game', mode: 'publish', channel: 'feishu' },
    { action: 'unpublish', project: 'proj-legacy-1', kind: 'game', mode: 'stop', channel: 'feishu' },
  ]);

  // 3. End-to-end router test with default config (no explicit requireDeployApproval) invokes browser approval for /deploy and /deploy stop.
  const defaultChannel = makeChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner_1'],
    }),
  });
  assert.equal(defaultChannel.config.requireDeployApproval, true);
  const now = new Date().toISOString();
  const { store } = makeMemoryStore([defaultChannel], [{
    channelId: defaultChannel.id,
    externalThreadKey: 'oc_deploy_1',
    externalChatId: 'oc_deploy_1',
    externalSenderId: 'owner_1',
    externalSenderName: 'Owner',
    superAgentChatId: 'chat-deploy-1',
    contextMeta: null,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  }]);
  const sent: OutboundChannelMessage[] = [];
  const router = createChannelRouter({
    store,
    coordinator: createLocalChannelCoordinator(),
    runner: {
      runTurn: async () => ({ chatId: 'chat-deploy-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      stopTurn: async () => {},
      answerApproval: async () => ({ chatId: 'chat-deploy-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
      getChat: async (_owner, chatId) => ({
        chatId,
        state: 'idle',
        assistantText: 'Ready',
        artifacts: [{ id: 'art-1', kind: 'game-project', title: 'Space Pong', projectId: 'proj-default-1' }],
        approvals: [],
      }),
    },
    deploy: channelDeploy,
    publicOrigin: 'https://cloud.example.test',
  });

  const pubReply = await router.handleInbound(defaultChannel, {
    channelId: defaultChannel.id,
    platform: 'feishu',
    eventId: 'ev-deploy-default-pub',
    chatId: 'oc_deploy_1',
    threadKey: 'oc_deploy_1',
    senderId: 'owner_1',
    chatType: 'group',
    isMentioned: true,
    text: '/deploy',
  }, { dryRun: false, adapter: makeCaptureAdapter(sent) });
  assert.equal(pubReply.handled, true);
  assert.equal(pubReply.replies[0]?.links?.[0]?.url, 'https://cloud.example.test/approve/deploy/proj-default-1');

  const stopReply = await router.handleInbound(defaultChannel, {
    channelId: defaultChannel.id,
    platform: 'feishu',
    eventId: 'ev-deploy-default-stop',
    chatId: 'oc_deploy_1',
    threadKey: 'oc_deploy_1',
    senderId: 'owner_1',
    chatType: 'group',
    isMentioned: true,
    text: '/deploy stop',
  }, { dryRun: false, adapter: makeCaptureAdapter(sent) });
  assert.equal(stopReply.handled, true);
  assert.equal(stopReply.replies[0]?.links?.[0]?.url, 'https://cloud.example.test/approve/unpublish/proj-default-1');
  assert.equal(publicationChanges.length, 0, 'Default channel /deploy and /deploy stop must not mutate publication before browser approval');

  // 4. Once publishApprovals.require returns null (approved), publication.change executes cleanly.
  requireConsent = false;
  const approvedPublish = await channelDeploy.publishProject(owner, {
    targetKind: 'game',
    projectId: 'proj-default-1',
    requireApproval: true,
    channelPlatform: 'feishu',
  });
  assert.equal(approvedPublish.status, 'published');
  assert.equal(approvedPublish.url, 'https://play.example.test/proj-default-1');
  assert.deepEqual(publicationChanges, [{ projectId: 'proj-default-1', action: 'publish' }]);
});

test('A3: router rejects stale explicit approval IDs without mutating newer pending approvals', async () => {
  const channel = makeChannel({
    config: normalizeChannelConfig('feishu', {
      accessPolicy: 'allowlist',
      allowedSenders: ['owner_1'],
      routingMode: 'direct_session',
    }),
  });
  const now = new Date().toISOString();
  const { store } = makeMemoryStore([channel], [{
    channelId: channel.id,
    externalThreadKey: 'oc_approve_1',
    externalChatId: 'oc_approve_1',
    externalSenderId: 'owner_1',
    externalSenderName: 'Owner',
    superAgentChatId: 'sess-approve-1',
    contextMeta: null,
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  }]);

  let pendingApprovals = [{ id: 'approval-new', title: 'Render final video', estimatedCredits: 12 }];
  const answerCalls: Array<{ chatId: string; approvalId: string; accepted: boolean }> = [];
  const runner: ChannelSuperAgentRunner = {
    runTurn: async () => ({ chatId: 'sess-approve-1', state: 'idle', assistantText: '', artifacts: [], approvals: [] }),
    stopTurn: async () => {},
    getChat: async (_owner, chatId) => ({
      chatId,
      state: pendingApprovals.length > 0 ? 'waiting' : 'idle',
      assistantText: 'Waiting confirmation',
      artifacts: [],
      approvals: [...pendingApprovals],
    }),
    answerApproval: async (_owner, chatId, approvalId, accepted) => {
      answerCalls.push({ chatId, approvalId, accepted });
      pendingApprovals = pendingApprovals.filter((a) => a.id !== approvalId);
      return {
        chatId,
        state: 'idle',
        assistantText: accepted ? `Approved ${approvalId}` : `Rejected ${approvalId}`,
        artifacts: [],
        approvals: [...pendingApprovals],
      };
    },
  };

  const sent: OutboundChannelMessage[] = [];
  const adapter = makeCaptureAdapter(sent);
  const router = createChannelRouter({
    store,
    coordinator: createLocalChannelCoordinator(),
    runner,
    publicOrigin: 'https://cloud.example.test',
  });

  // 1. Slash command with stale approval ID must not approve approval-new.
  const staleSlash = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-stale-slash',
    chatId: 'oc_approve_1',
    threadKey: 'oc_approve_1',
    senderId: 'owner_1',
    chatType: 'dm',
    isMentioned: true,
    text: '/approve approval-old',
  }, { dryRun: false, adapter });
  assert.equal(staleSlash.handled, true);
  assert.equal(answerCalls.length, 0, 'Stale /approve ID must not invoke answerApproval');
  assert.match(staleSlash.replies[0]?.text ?? '', /already been processed/i);

  // 2. Stale card button click for approval-old must not reject approval-new.
  const staleButton = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-stale-button',
    chatId: 'oc_approve_1',
    threadKey: 'oc_approve_1',
    senderId: 'owner_1',
    chatType: 'dm',
    isMentioned: true,
    text: '/reject',
    interactionAction: { kind: 'reject', targetId: 'approval-old', sessionId: 'sess-approve-1' },
  }, { dryRun: false, adapter });
  assert.equal(staleButton.handled, true);
  assert.equal(answerCalls.length, 0, 'Stale card button must not invoke answerApproval');
  assert.match(staleButton.replies[0]?.text ?? '', /already been processed/i);

  // 3. Matching explicit ID still approves approval-new cleanly (dedup was not poisoned by stale ID).
  const validApprove = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-valid-approve',
    chatId: 'oc_approve_1',
    threadKey: 'oc_approve_1',
    senderId: 'owner_1',
    chatType: 'dm',
    isMentioned: true,
    text: '/approve approval-new',
  }, { dryRun: false, adapter });
  assert.equal(validApprove.handled, true);
  assert.deepEqual(answerCalls, [{ chatId: 'sess-approve-1', approvalId: 'approval-new', accepted: true }]);

  // 4. Bare /approve when no approvals remain returns the no-pending message.
  const emptyApprove = await router.handleInbound(channel, {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-empty-approve',
    chatId: 'oc_approve_1',
    threadKey: 'oc_approve_1',
    senderId: 'owner_1',
    chatType: 'dm',
    isMentioned: true,
    text: '/approve',
  }, { dryRun: false, adapter });
  assert.equal(emptyApprove.handled, true);
  assert.match(emptyApprove.replies[0]?.text ?? '', /no pending approvals/i);
});
