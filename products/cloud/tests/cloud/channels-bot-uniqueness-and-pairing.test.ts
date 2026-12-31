import { LocalPublishApprovalStore, PublishApprovals } from '../../shared/publish-approval.ts';
import { publishApprovalRoutes } from '../../src/routes/publish-approval.ts';
import { createCloudChannelAdapters } from '../../src/channels/cloud-adapters.ts';
import { completeFeishuPublication } from '../../src/channels/feishu-publish-request.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeChannelConfig,
  type ChannelMessageRecord,
  type ChannelPairingRecord,
  type ChannelSessionRecord,
} from '../../shared/channels.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import {
  decodeDiscordBotIdFromToken,
  deriveChannelBotMatchKeys,
  deriveChannelBotUniqueKey,
  extractSlackAppIdFromToken,
  isPgBotUniqueViolation,
} from '../../src/channels/bot-identity-key.ts';
import { buildFeishuCardPayload } from '../../src/channels/adapters/feishu-cards.ts';
import { parseFeishuEventPayload } from '../../src/channels/adapters/feishu.ts';
import { buildDiscordMessagePayload } from '../../src/channels/adapters/discord-formatters.ts';
import { discordAdapter } from '../../src/channels/adapters/discord.ts';
import { buildSlackBlocks, slackAdapter } from '../../src/channels/adapters/slack.ts';
import { buildChannelErrorOutbound } from '../../src/channels/error-presenter.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import { createChannelRouter } from '../../src/channels/router.ts';
import { createChannelService } from '../../src/channels/service.ts';
import type {
  ChannelOwner,
  ChannelStorePort,
  ChannelSuperAgentRunner,
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';

function createRichMemoryChannelStore(initial: DecryptedChannel[] = []) {
  const channels = new Map<string, DecryptedChannel>();
  const pairings = new Map<string, ChannelPairingRecord>();
  const sessions = new Map<string, ChannelSessionRecord>();
  const messages: ChannelMessageRecord[] = [];
  let seq = 0;

  for (const ch of initial) {
    channels.set(ch.id, {
      ...ch,
      botUniqueKey: ch.botUniqueKey ?? deriveChannelBotUniqueKey(ch.platform, ch.credentials, ch.botIdentity),
    });
  }

  const store: ChannelStorePort & {
    _channels: Map<string, DecryptedChannel>;
    _pairings: Map<string, ChannelPairingRecord>;
    _sessions: Map<string, ChannelSessionRecord>;
    _messages: ChannelMessageRecord[];
  } = {
    _channels: channels,
    _pairings: pairings,
    _sessions: sessions,
    _messages: messages,

    async listByOwner(owner: ChannelOwner) {
      return [...channels.values()].filter(
        (c) => c.workspaceId === owner.workspaceId && c.ownerId === owner.ownerId,
      );
    },
    async getByOwner(owner: ChannelOwner, channelId: string) {
      const ch = channels.get(channelId);
      if (!ch || ch.workspaceId !== owner.workspaceId || ch.ownerId !== owner.ownerId) return null;
      return ch;
    },
    async getByIdPublic(channelId: string) {
      return channels.get(channelId) ?? null;
    },
    async listEnabledPersistent() {
      return [...channels.values()].filter((c) => c.enabled);
    },
    async findConflictingBot(platform, candidateKeys, options) {
      const needle = new Set(candidateKeys);
      for (const ch of channels.values()) {
        if (ch.platform !== platform || ch.id === options?.excludeChannelId) continue;
        const rowKeys = new Set(deriveChannelBotMatchKeys(ch.platform, ch.credentials, ch.botIdentity));
        if (ch.botUniqueKey) rowKeys.add(ch.botUniqueKey);
        if ([...rowKeys].some((k) => needle.has(k))) {
          return { channel: ch, workspaceName: ch.workspaceName ?? null };
        }
      }
      return null;
    },
    async create(input) {
      const now = new Date().toISOString();
      const record: DecryptedChannel = {
        id: input.id,
        workspaceId: input.workspaceId,
        workspaceName: null,
        ownerId: input.ownerId,
        platform: input.platform,
        name: input.name,
        enabled: input.enabled,
        transport: input.transport,
        config: input.config,
        credentialsKeyVersion: 1,
        credentialsEncrypted: '',
        credentials: input.credentials,
        botUniqueKey: input.botUniqueKey ?? deriveChannelBotUniqueKey(input.platform, input.credentials, input.botIdentity),
        webhookSecretHash: input.webhookSecretHash ?? null,
        botIdentity: input.botIdentity ?? null,
        status: input.enabled ? 'connecting' : 'disconnected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: now,
        updatedAt: now,
      };
      channels.set(record.id, record);
      return record;
    },
    async update(owner, channelId, patch) {
      const cur = channels.get(channelId);
      if (!cur || cur.workspaceId !== owner.workspaceId || cur.ownerId !== owner.ownerId) return null;
      const next: DecryptedChannel = {
        ...cur,
        ...patch,
        credentials: patch.credentials ?? cur.credentials,
        config: patch.config ?? cur.config,
        botIdentity: patch.botIdentity !== undefined ? patch.botIdentity : cur.botIdentity,
        botUniqueKey: patch.botUniqueKey !== undefined ? patch.botUniqueKey : cur.botUniqueKey,
        updatedAt: new Date().toISOString(),
      };
      channels.set(channelId, next);
      return next;
    },
    async updateRuntimeState(channelId, patch) {
      const cur = channels.get(channelId);
      if (!cur) return;
      channels.set(channelId, {
        ...cur,
        status: patch.status ?? cur.status,
        lastError: patch.lastError !== undefined ? patch.lastError : cur.lastError,
        lastConnectedAt: patch.lastConnectedAt !== undefined ? patch.lastConnectedAt : cur.lastConnectedAt,
        lastEventAt: patch.lastEventAt !== undefined ? patch.lastEventAt : cur.lastEventAt,
        botIdentity: patch.botIdentity !== undefined ? patch.botIdentity : cur.botIdentity,
      });
    },
    async delete(owner, channelId) {
      const cur = channels.get(channelId);
      if (!cur || cur.workspaceId !== owner.workspaceId || cur.ownerId !== owner.ownerId) return false;
      channels.delete(channelId);
      return true;
    },
    async getSession(channelId, threadKey) {
      return sessions.get(`${channelId}:${threadKey}`) ?? null;
    },
    async listSessions(channelId, limit = 50) {
      return [...sessions.values()].filter((s) => s.channelId === channelId).slice(0, limit);
    },
    async upsertSession(input) {
      const key = `${input.channelId}:${input.externalThreadKey}`;
      const existing = sessions.get(key);
      const now = new Date().toISOString();
      const rec: ChannelSessionRecord = {
        channelId: input.channelId,
        externalChatId: input.externalChatId,
        externalThreadKey: input.externalThreadKey,
        externalSenderId: input.externalSenderId,
        externalSenderName: input.externalSenderName ?? existing?.externalSenderName ?? null,
        superAgentChatId: input.superAgentChatId,
        contextMeta: input.contextMeta ?? existing?.contextMeta ?? null,
        lastMessageAt: now,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      sessions.set(key, rec);
      return rec;
    },
    async deleteSession(channelId, threadKey) {
      sessions.delete(`${channelId}:${threadKey}`);
    },
    async listPairings(channelId, limit = 50) {
      return [...pairings.values()].filter((p) => p.channelId === channelId).slice(0, limit);
    },
    async findPendingPairingBySender(channelId, externalSenderId) {
      return [...pairings.values()].find(
        (p) => p.channelId === channelId && p.externalSenderId === externalSenderId && p.status === 'pending',
      ) ?? null;
    },
    async findPairingById(channelId, pairingId) {
      const p = pairings.get(pairingId);
      return p && p.channelId === channelId ? p : null;
    },
    async createPairing(input) {
      const now = new Date().toISOString();
      const rec: ChannelPairingRecord = {
        id: `pair_${++seq}`,
        channelId: input.channelId,
        kind: input.kind,
        code: input.code,
        role: input.role ?? 'collaborator',
        externalSenderId: input.externalSenderId ?? null,
        externalSenderName: input.externalSenderName ?? null,
        status: 'pending',
        expiresAt: input.expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      pairings.set(rec.id, rec);
      return rec;
    },
    async findPairingByCode(channelId, code) {
      return [...pairings.values()].find((p) => p.channelId === channelId && p.code === code) ?? null;
    },
    async updatePairingStatus(channelId, pairingId, status) {
      const cur = pairings.get(pairingId);
      if (!cur || cur.channelId !== channelId) return null;
      if (status !== 'pending' && cur.status !== 'pending') return null;
      const next: ChannelPairingRecord = { ...cur, status, updatedAt: new Date().toISOString() };
      pairings.set(pairingId, next);
      return next;
    },
    async recordMessage(input) {
      const rec: ChannelMessageRecord = {
        id: `msg_${++seq}`,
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
      };
      messages.push(rec);
      return rec;
    },
    async listMessages(channelId, limit = 50) {
      return messages.filter((m) => m.channelId === channelId).slice(0, limit);
    },
  };

  return store;
}

function makeStubRunner(): ChannelSuperAgentRunner {
  return {
    runTurn: async () => ({
      chatId: 'chat_stub_1',
      state: 'idle',
      assistantText: 'ok',
      artifacts: [],
      approvals: [],
    }),
    stopTurn: async () => {},
    answerApproval: async () => ({
      chatId: 'chat_stub_1',
      state: 'idle',
      assistantText: 'ok',
      artifacts: [],
      approvals: [],
    }),
    getChat: async () => null,
  };
}

function makeChannelFixture(overrides: Partial<DecryptedChannel> = {}): DecryptedChannel {
  const now = new Date().toISOString();
  const platform = overrides.platform ?? 'feishu';
  const credentials = overrides.credentials ?? {
    appId: 'cli_fixture_1',
    appSecret: ['sec', 'fixture', '9999'].join('_'),
  };
  return {
    id: overrides.id ?? 'ch_fixture_1',
    workspaceId: overrides.workspaceId ?? 'ws_alpha',
    workspaceName: overrides.workspaceName !== undefined ? overrides.workspaceName : 'Team Alpha',
    ownerId: overrides.ownerId ?? 'owner_1',
    platform,
    name: overrides.name ?? 'Odi Bot',
    enabled: overrides.enabled ?? true,
    transport: overrides.transport ?? (platform === 'discord' ? 'discord_gateway' : platform === 'slack' ? 'slack_socket_mode' : 'feishu_ws'),
    config: overrides.config ?? normalizeChannelConfig(platform, {
      domain: platform === 'feishu' ? 'feishu' : undefined,
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
      groupRequireMention: true,
    }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    credentials,
    botUniqueKey: overrides.botUniqueKey ?? deriveChannelBotUniqueKey(platform, credentials, overrides.botIdentity),
    webhookSecretHash: null,
    botIdentity: overrides.botIdentity ?? null,
    status: 'connected',
    lastError: null,
    lastConnectedAt: now,
    lastEventAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeSyntheticSnowflake(...parts: string[]): string {
  return parts.join('');
}

// ============================================================================
// OPEND-9170: Single Bot -> Single Workspace uniqueness
// ============================================================================

test('OPEND-9170: bot-identity-key derives canonical keys and detects PG unique constraint violations', () => {
  const discordBotId = makeSyntheticSnowflake('123456', '789012', '345678');
  const discordToken = `${Buffer.from(discordBotId).toString('base64')}.Gb1234.fakeHmacSignature000`;

  assert.equal(decodeDiscordBotIdFromToken(discordToken), discordBotId);
  assert.equal(decodeDiscordBotIdFromToken('not-a-discord-token'), null);

  assert.equal(deriveChannelBotUniqueKey('feishu', { appId: ' cli_a1b2c3 ' }), 'app:cli_a1b2c3');
  assert.equal(deriveChannelBotUniqueKey('discord', { botToken: discordToken }), `bot:${discordBotId}`);
  assert.equal(
    deriveChannelBotUniqueKey('discord', { botToken: 'synthetic-token-abc' })?.startsWith('token:'),
    true,
  );

  const slackAppToken = ['xapp', '1', 'A0123456789', '9876543210', 'deadbeef'].join('-');
  assert.equal(extractSlackAppIdFromToken(slackAppToken), 'A0123456789');
  assert.equal(deriveChannelBotUniqueKey('slack', { appToken: slackAppToken }), 'app:A0123456789');

  const matchKeys = deriveChannelBotMatchKeys(
    'slack',
    { appToken: slackAppToken, botToken: ['xoxb', 'fixture', 'tok'].join('-') },
    { botId: 'U_BOT_42' },
  );
  assert.ok(matchKeys.includes('app:A0123456789'));
  assert.ok(matchKeys.includes('bot:U_BOT_42'));
  assert.ok(matchKeys.some((k) => k.startsWith('token:')));

  assert.equal(
    isPgBotUniqueViolation({ code: '23505', constraint: 'idx_channels_platform_bot_unique_key' }),
    true,
  );
  assert.equal(
    isPgBotUniqueViolation({ cause: { code: '23505', constraint_name: 'idx_channels_platform_bot_unique_key' } }),
    true,
  );
  assert.equal(isPgBotUniqueViolation({ code: '23505', constraint: 'other_index' }), false);
});

test('OPEND-9170: ChannelService blocks binding the same bot across workspaces while guarding cross-tenant workspace names', async () => {
  const store = createRichMemoryChannelStore();
  const workspaceNames: Record<string, string> = {
    ws_alpha: 'Team Alpha',
    ws_beta: 'Team Beta',
    ws_gamma: 'Team Gamma',
  };
  const memberships = new Set<string>(['ws_alpha:owner_1', 'ws_beta:owner_1', 'ws_alpha:member_2']);
  const noopFetch: typeof fetch = async () => Response.json({ ok: false }, { status: 404 });

  const service = createChannelService({
    store,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: noopFetch,
    resolveWorkspaceName: async (wsId) => workspaceNames[wsId] ?? null,
    hasWorkspaceMembership: async (wsId, userId) => memberships.has(`${wsId}:${userId}`),
  });

  const sharedFeishuCreds = {
    appId: 'cli_shared_feishu_01',
    appSecret: ['sec', 'shared', '1111'].join('_'),
  };
  const created = await service.create(
    { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
    {
      platform: 'feishu',
      name: 'Alpha Feishu',
      enabled: true,
      credentials: sharedFeishuCreds,
    },
  );
  assert.equal(created.channel.platform, 'feishu');

  // 1. Same owner in another workspace -> 409 revealing bound workspaceName, sameWorkspace=false
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        {
          platform: 'feishu',
          name: 'Beta Duplicate',
          enabled: true,
          credentials: sharedFeishuCreds,
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.status, 409);
      assert.equal(err.details?.workspaceName, 'Team Alpha');
      assert.equal(err.details?.sameWorkspace, false);
      return true;
    },
  );

  // 2. Same owner in the SAME workspace -> 409 with sameWorkspace=true
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
        {
          platform: 'feishu',
          name: 'Alpha Duplicate',
          enabled: true,
          credentials: sharedFeishuCreds,
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.details?.workspaceName, 'Team Alpha');
      assert.equal(err.details?.sameWorkspace, true);
      return true;
    },
  );

  // 3. Member of ws_alpha trying in ws_gamma -> authorized to see Team Alpha name
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_gamma', ownerId: 'member_2' },
        {
          platform: 'feishu',
          name: 'Member Duplicate',
          enabled: true,
          credentials: sharedFeishuCreds,
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.details?.workspaceName, 'Team Alpha');
      return true;
    },
  );

  // 4. Unrelated tenant (stranger_3 not in ws_alpha) -> 409 WITHOUT leaking Team Alpha name!
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_gamma', ownerId: 'stranger_3' },
        {
          platform: 'feishu',
          name: 'Stranger Duplicate',
          enabled: true,
          credentials: sharedFeishuCreds,
        },
      ),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.status, 409);
      assert.equal(err.details?.workspaceName, undefined);
      assert.equal(JSON.stringify(err.toJSON()).includes('Team Alpha'), false);
      return true;
    },
  );

  // 5. Updating the SAME channel (name / secret) succeeds without self-conflict
  const updated = await service.update(
    { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
    created.channel.id,
    { name: 'Alpha Feishu Renamed', credentials: { appSecret: ['sec', 'rotated', '2222'].join('_') } },
  );
  assert.equal(updated.channel.name, 'Alpha Feishu Renamed');

  // 6. Legacy duplicate channel (seeded directly into DB): disabling is ALLOWED, re-enabling is BLOCKED
  const legacyDup = makeChannelFixture({
    id: 'ch_legacy_dup',
    workspaceId: 'ws_beta',
    workspaceName: 'Team Beta',
    ownerId: 'owner_1',
    platform: 'feishu',
    credentials: sharedFeishuCreds,
    botUniqueKey: null,
    enabled: true,
  });
  store._channels.set(legacyDup.id, legacyDup);

  const disabledDup = await service.update(
    { workspaceId: 'ws_beta', ownerId: 'owner_1' },
    legacyDup.id,
    { enabled: false },
  );
  assert.equal(disabledDup.channel.enabled, false);

  await assert.rejects(
    () =>
      service.update(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        legacyDup.id,
        { enabled: true },
      ),
    (err: unknown) => err instanceof CloudError && err.code === 'CHANNEL_BOT_ALREADY_BOUND' && err.status === 409,
  );

  // 7. Discord + Slack cross-workspace uniqueness also enforced
  const discordToken = `${Buffer.from(makeSyntheticSnowflake('987654', '321098', '765432')).toString('base64')}.Gb9999.fixtureSig`;
  const discordChannel = await service.create(
    { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
    { platform: 'discord', name: 'Alpha Discord', enabled: true, credentials: { botToken: discordToken } },
  );
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        { platform: 'discord', name: 'Beta Discord', enabled: true, credentials: { botToken: discordToken } },
      ),
    (err: unknown) => err instanceof CloudError && err.code === 'CHANNEL_BOT_ALREADY_BOUND' && err.status === 409,
  );

  // 8. Editing Discord credentials replaces stale botIdentity & botUniqueKey (releases old bot, claims new bot)
  const discordBotId2 = makeSyntheticSnowflake('555444', '333222', '111000');
  const discordToken2 = `${Buffer.from(discordBotId2).toString('base64')}.Gb8888.fixtureSig2`;
  const storedDiscord = store._channels.get(discordChannel.channel.id)!;
  store._channels.set(storedDiscord.id, {
    ...storedDiscord,
    botIdentity: { botId: makeSyntheticSnowflake('987654', '321098', '765432'), botName: 'OldBot' },
  });
  await service.update(
    { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
    discordChannel.channel.id,
    { credentials: { botToken: discordToken2 } },
  );
  assert.equal(store._channels.get(discordChannel.channel.id)?.botUniqueKey, `bot:${discordBotId2}`);
  // Old bot is now free to bind in ws_beta while new bot is blocked in ws_beta
  await service.create(
    { workspaceId: 'ws_beta', ownerId: 'owner_1' },
    { platform: 'discord', name: 'Beta Reclaimed Old Bot', enabled: true, credentials: { botToken: discordToken } },
  );
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        { platform: 'discord', name: 'Beta Duplicate New Bot', enabled: true, credentials: { botToken: discordToken2 } },
      ),
    (err: unknown) => err instanceof CloudError && err.code === 'CHANNEL_BOT_ALREADY_BOUND' && err.status === 409,
  );

  const slackAppToken = ['xapp', '1', 'A9988776655', '123456', 'fixture'].join('-');
  const slackBotToken = ['xoxb', 'fixture', 'alpha'].join('-');
  await service.create(
    { workspaceId: 'ws_alpha', ownerId: 'owner_1' },
    { platform: 'slack', name: 'Alpha Slack', enabled: true, credentials: { appToken: slackAppToken, botToken: slackBotToken } },
  );
  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        { platform: 'slack', name: 'Beta Slack', enabled: true, credentials: { appToken: slackAppToken, botToken: ['xoxb', 'fixture', 'beta'].join('-') } },
      ),
    (err: unknown) => err instanceof CloudError && err.code === 'CHANNEL_BOT_ALREADY_BOUND' && err.status === 409,
  );
});

test('OPEND-9170: PG unique constraint race on create maps cleanly to 409 CHANNEL_BOT_ALREADY_BOUND', async () => {
  const existing = makeChannelFixture({
    id: 'ch_race_existing',
    workspaceId: 'ws_alpha',
    workspaceName: 'Team Alpha',
    ownerId: 'owner_1',
  });
  const baseStore = createRichMemoryChannelStore([existing]);
  let checkCount = 0;
  const raceStore: ChannelStorePort = {
    ...baseStore,
    async findConflictingBot(platform, keys, opts) {
      checkCount += 1;
      // First pre-check misses (simulating concurrent race); second lookup after PG 23505 finds it.
      if (checkCount === 1) return null;
      return baseStore.findConflictingBot!(platform, keys, opts);
    },
    async create() {
      throw Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint: 'idx_channels_platform_bot_unique_key',
      });
    },
  };

  const service = createChannelService({
    store: raceStore,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async () => Response.json({ ok: false }, { status: 404 }),
  });

  await assert.rejects(
    () =>
      service.create(
        { workspaceId: 'ws_beta', ownerId: 'owner_1' },
        { platform: 'feishu', name: 'Race Bot', enabled: true, credentials: existing.credentials },
      ),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.status, 409);
      assert.equal(err.details?.workspaceName, 'Team Alpha');
      return true;
    },
  );
});

test('OPEND-9170: Feishu 1-click registration rejects already-bound appId with 409 and cleans up session', async () => {
  const existing = makeChannelFixture({
    id: 'ch_existing_feishu',
    workspaceId: 'ws_alpha',
    workspaceName: 'Team Alpha',
    ownerId: 'owner_1',
    credentials: { appId: 'cli_quick_bound_1', appSecret: ['sec', 'existing', '1'].join('_') },
  });
  const store = createRichMemoryChannelStore([existing]);
  const feishuAccountsOrigin = ['https://accounts', 'feishu', 'cn'].join('.');
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = String(init?.body ?? '');
    if (url.startsWith(feishuAccountsOrigin) && body.includes('action=begin')) {
      return Response.json({
        device_code: 'dev_code_1',
        verification_uri_complete: `${feishuAccountsOrigin}/page/launcher?user_code=CODE-1`,
        user_code: 'CODE-1',
        interval: 2,
        expire_in: 600,
      });
    }
    if (url.startsWith(feishuAccountsOrigin) && body.includes('action=poll')) {
      return Response.json({
        client_id: 'cli_quick_bound_1',
        client_secret: ['sec', 'new', '2'].join('_'),
        user_info: { open_id: 'ou_owner_quick' },
      });
    }
    return Response.json({ code: 0, bot: { app_name: 'Odi Quick' } });
  };

  const service = createChannelService({
    store,
    coordinator: createLocalChannelCoordinator(),
    router: {
      handleInbound: async () => ({ handled: false, replies: [] }),
      handleConcurrencyLimited: async () => {},
      abortChannelTurns: () => 0,
    },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: fakeFetch,
    resolveWorkspaceName: async (wsId) => (wsId === 'ws_alpha' ? 'Team Alpha' : 'Team Beta'),
  });

  const begun = await service.beginFeishuRegistration(
    { workspaceId: 'ws_beta', ownerId: 'owner_1' },
    { domain: 'feishu' },
  );

  await assert.rejects(
    () => service.pollFeishuRegistration({ workspaceId: 'ws_beta', ownerId: 'owner_1' }, begun.registrationId),
    (err: unknown) => {
      assert.ok(err instanceof CloudError);
      assert.equal(err.code, 'CHANNEL_BOT_ALREADY_BOUND');
      assert.equal(err.status, 409);
      assert.equal(err.details?.workspaceName, 'Team Alpha');
      return true;
    },
  );

  // Session must have been deleted so subsequent polls return 404 instead of looping forever.
  await assert.rejects(
    () => service.pollFeishuRegistration({ workspaceId: 'ws_beta', ownerId: 'owner_1' }, begun.registrationId),
    (err: unknown) => err instanceof CloudError && err.code === 'NOT_FOUND',
  );
});

// ============================================================================
// OPEND-9153: Workspace name on bot error & billing notification cards
// ============================================================================

test('OPEND-9153: buildChannelErrorOutbound includes workspace subtitle and billing body context in zh and en', () => {
  const zhBilling = buildChannelErrorOutbound({
    platform: 'feishu',
    chatId: 'oc_1',
    isZh: true,
    publicOrigin: 'https://cloud.example.test',
    httpStatus: 402,
    code: 'BILLING_INSUFFICIENT_CREDITS',
    workspaceName: 'Team Basic',
  });
  assert.equal(zhBilling.subtitle, '工作区：Team Basic');
  assert.ok(zhBilling.text.startsWith('**工作区**：Team Basic\n\n'));

  const enDailyLimit = buildChannelErrorOutbound({
    platform: 'discord',
    chatId: 'dc_1',
    isZh: false,
    publicOrigin: 'https://cloud.example.test',
    httpStatus: 422,
    code: 'BILLING_DAILY_LIMIT_EXCEEDED',
    workspaceName: 'Team Basic',
  });
  assert.equal(enDailyLimit.subtitle, 'Workspace: Team Basic');
  assert.ok(enDailyLimit.text.startsWith('**Workspace**: Team Basic\n\n'));

  const noWorkspace = buildChannelErrorOutbound({
    platform: 'feishu',
    chatId: 'oc_1',
    isZh: true,
    publicOrigin: 'https://cloud.example.test',
    httpStatus: 402,
    code: 'BILLING_INSUFFICIENT_CREDITS',
  });
  assert.equal(noWorkspace.subtitle, undefined);
  assert.equal(noWorkspace.text.includes('**工作区**'), false);
});

// ============================================================================
// OPEND-8931: Owner interactive pairing approval card + Web deep-link
// ============================================================================

test('OPEND-8931: unbound owner receives self-pairing deep-link; collaborator triggers Owner DM approve/reject card with strict owner guard and idempotency', async () => {
  // 1. Unbound channel: first DM gets owner self-pairing card with deep-link and NO owner DM push
  const unboundChannel = makeChannelFixture({
    id: 'ch_unbound_1',
    workspaceName: 'Team Basic',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'pairing',
      allowedSenders: [],
      collaboratorSenders: [],
    }),
  });
  const unboundStore = createRichMemoryChannelStore([unboundChannel]);
  const unboundRequests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const makeFeishuFetch = (log: typeof unboundRequests): typeof fetch => async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' && init.body.trim()
      ? (JSON.parse(init.body) as Record<string, unknown>)
      : undefined;
    log.push({ method, url, body });
    if (url.includes('/tenant_access_token/')) {
      return Response.json({ code: 0, tenant_access_token: 'tok-pair', expire: 7200 });
    }
    if (method === 'PATCH') {
      return Response.json({ code: 0 });
    }
    return Response.json({ code: 0, data: { message_id: `om_msg_${log.length}` } });
  };

  const unboundRouter = createChannelRouter({
    store: unboundStore,
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: makeFeishuFetch(unboundRequests),
  });

  const firstOwnerDm = await unboundRouter.handleInbound(unboundChannel, {
    channelId: unboundChannel.id,
    platform: 'feishu',
    eventId: 'ev_unbound_1',
    chatId: 'oc_dm_owner',
    threadKey: 'oc_dm_owner',
    senderId: 'ou_first_owner',
    senderName: 'Owner Alice',
    chatType: 'dm',
    isMentioned: true,
    text: '你好',
  }, { dryRun: false });

  assert.equal(firstOwnerDm.handled, false);
  assert.equal(firstOwnerDm.ignoredReason, 'pairing_required');
  assert.equal(firstOwnerDm.replies.length, 1);
  assert.ok(firstOwnerDm.replies[0]?.links?.some((l) => l.url.includes(`/settings/channels?channelId=${unboundChannel.id}&pairingCode=`)));
  assert.equal(firstOwnerDm.replies[0]?.actions?.length ?? 0, 0);
  // No open_id proactive push sent when no owner is bound
  assert.equal(unboundRequests.some((r) => r.url.includes('receive_id_type=open_id')), false);

  // 2. Bound channel: new collaborator sends DM -> requester gets collaborator card + Owner gets interactive [Approve]/[Reject] card via open_id DM
  const boundChannel = makeChannelFixture({
    id: 'ch_bound_feishu',
    workspaceName: 'Team Basic',
    config: normalizeChannelConfig('feishu', {
      domain: 'feishu',
      accessPolicy: 'pairing',
      allowedSenders: ['ou_bound_owner'],
      collaboratorSenders: [],
    }),
  });
  const boundStore = createRichMemoryChannelStore([boundChannel]);
  const feishuLog: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const runner = makeStubRunner();
  const prompts: string[] = [];
  const boundRouter = createChannelRouter({
    store: boundStore,
    coordinator: createLocalChannelCoordinator(),
    runner: { ...runner, async runTurn(owner, input) {
      prompts.push(input.text);
      return runner.runTurn(owner, input);
    } },
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: makeFeishuFetch(feishuLog),
  });

  const collabDm = await boundRouter.handleInbound(boundChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_collab_1',
    chatId: 'oc_dm_bob',
    threadKey: 'oc_dm_bob',
    senderId: 'ou_collab_bob',
    senderName: 'Bob',
    chatType: 'dm',
    isMentioned: true,
    text: '帮我画海报',
  }, { dryRun: false });

  assert.equal(collabDm.handled, false);
  assert.equal(collabDm.ignoredReason, 'pairing_required');
  assert.equal(collabDm.replies.length, 1);
  const pairingRecords = await boundStore.listPairings(boundChannel.id);
  assert.equal(pairingRecords.length, 1);
  const pairing = pairingRecords[0]!;
  assert.equal(pairing.role, 'collaborator');
  assert.equal(pairing.status, 'pending');
  assert.equal(collabDm.replies[0]?.links?.length, 1);
  assert.equal(collabDm.replies[0]?.links?.[0]?.label, '去创建我的 Odi');
  assert.equal(collabDm.replies[0]?.text.includes(pairing.code), false);
  assert.ok(
    collabDm.replies[0]?.links?.some((l) => l.url === 'https://cloud.example.test/settings/channels'),
    'Collaborator card must include Configure My Odi link',
  );

  const ownerPush = feishuLog.find((r) => r.method === 'POST' && r.url.includes('receive_id_type=open_id'));
  assert.ok(ownerPush, 'Bound Owner must receive proactive DM push via Feishu open_id');
  assert.equal(ownerPush.body?.receive_id, 'ou_bound_owner');
  const ownerPushCard = String(ownerPush.body?.content ?? '');
  assert.equal(ownerPushCard.includes(pairing.code), false);
  assert.ok(ownerPushCard.includes('pairing_approve'), 'Owner approval card must include pairing_approve button');
  assert.ok(ownerPushCard.includes('pairing_reject'), 'Owner approval card must include pairing_reject button');
  assert.ok(ownerPushCard.includes('Team Basic'), 'Owner approval card must include workspace name');

  // Repeat DM from the same pending collaborator is deduped (no 2nd Owner push within TTL)
  const ownerPushCountBefore = feishuLog.filter((r) => r.url.includes('receive_id_type=open_id')).length;
  await boundRouter.handleInbound(boundChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_collab_2',
    chatId: 'oc_dm_bob',
    threadKey: 'oc_dm_bob',
    senderId: 'ou_collab_bob',
    senderName: 'Bob',
    chatType: 'dm',
    isMentioned: true,
    text: '再发一次',
  }, { dryRun: false });
  assert.equal(
    feishuLog.filter((r) => r.url.includes('receive_id_type=open_id')).length,
    ownerPushCountBefore,
    'Duplicate pending collaborator DM must not spam Owner with another approval card',
  );

  // 3. Non-owner clicking pairing_approve is strictly blocked without mutating pairing or patching card
  const patchCountBefore = feishuLog.filter((r) => r.method === 'PATCH').length;
  const nonOwnerClick = await boundRouter.handleInbound(boundChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_non_owner_click',
    chatId: 'oc_dm_bob',
    threadKey: 'oc_dm_bob',
    senderId: 'ou_collab_bob',
    chatType: 'dm',
    isMentioned: true,
    messageId: 'om_owner_card_1',
    text: '',
    interactionAction: { kind: 'pairing_approve', targetId: pairing.id, sessionId: 'zh' },
  }, { dryRun: false });
  assert.equal(nonOwnerClick.handled, false);
  assert.equal(nonOwnerClick.ignoredReason, 'forbidden');
  assert.equal(boundStore._pairings.get(pairing.id)?.status, 'pending');
  assert.equal(boundStore._channels.get(boundChannel.id)?.config.allowedSenders.includes('ou_collab_bob'), false);
  assert.equal(feishuLog.filter((r) => r.method === 'PATCH').length, patchCountBefore);

  // 4. Bound Owner clicking pairing_approve approves collaborator & updates card in place with buttons removed
  const ownerApprove = await boundRouter.handleInbound(boundChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_owner_approve',
    chatId: 'oc_dm_owner',
    threadKey: 'oc_dm_owner',
    senderId: 'ou_bound_owner',
    chatType: 'dm',
    isMentioned: true,
    messageId: 'om_owner_card_1',
    text: '',
    interactionAction: { kind: 'pairing_approve', targetId: pairing.id, sessionId: 'zh' },
  }, { dryRun: false });
  assert.equal(ownerApprove.handled, true);
  assert.equal(boundStore._pairings.get(pairing.id)?.status, 'approved');
  const updatedChannel = boundStore._channels.get(boundChannel.id)!;
  assert.ok(updatedChannel.config.allowedSenders.includes('ou_collab_bob'));
  assert.ok(updatedChannel.config.collaboratorSenders?.includes('ou_collab_bob'));
  const approvePatch = feishuLog.find((r) => r.method === 'PATCH' && r.url.endsWith('/im/v1/messages/om_owner_card_1'));
  assert.ok(approvePatch, 'Approval must update the interactive card in place');
  const patchedCardContent = String(approvePatch.body?.content ?? '');
  assert.equal(patchedCardContent.includes('pairing_approve'), false, 'Terminal card must remove approve button');
  assert.equal(patchedCardContent.includes('pairing_reject'), false, 'Terminal card must remove reject button');

  // 5. Duplicate click on already-approved pairing is idempotent and does not error
  const dupApprove = await boundRouter.handleInbound(updatedChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_owner_approve_dup',
    chatId: 'oc_dm_owner',
    threadKey: 'oc_dm_owner',
    senderId: 'ou_bound_owner',
    chatType: 'dm',
    isMentioned: true,
    messageId: 'om_owner_card_1',
    text: '',
    interactionAction: { kind: 'pairing_approve', targetId: pairing.id, sessionId: 'zh' },
  }, { dryRun: false });
  assert.equal(dupApprove.handled, true);
  assert.deepEqual(prompts, ['帮我画海报']);
  assert.equal(boundStore._pairings.get(pairing.id)?.status, 'approved');

  // 6. Reject flow + Expired pairing flow
  const rejectPairing = await boundStore.createPairing({
    channelId: boundChannel.id,
    kind: 'pairing_request',
    code: 'REJ12345',
    role: 'collaborator',
    externalSenderId: 'ou_collab_carol',
    externalSenderName: 'Carol',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const ownerReject = await boundRouter.handleInbound(updatedChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_owner_reject',
    chatId: 'oc_dm_owner',
    threadKey: 'oc_dm_owner',
    senderId: 'ou_bound_owner',
    chatType: 'dm',
    isMentioned: true,
    messageId: 'om_owner_card_2',
    text: '',
    interactionAction: { kind: 'pairing_reject', targetId: rejectPairing.id, sessionId: 'zh' },
  }, { dryRun: false });
  assert.equal(ownerReject.handled, true);
  assert.equal(boundStore._pairings.get(rejectPairing.id)?.status, 'rejected');
  assert.equal(boundStore._channels.get(boundChannel.id)?.config.allowedSenders.includes('ou_collab_carol'), false);

  // Stale Studio approve on an already-rejected pairing must reject with 409 REVISION_CONFLICT
  // without granting access or fabricating 'approved'.
  const staleService = createChannelService({
    store: boundStore,
    coordinator: createLocalChannelCoordinator(),
    router: boundRouter,
    publicOrigin: 'https://cloud.example.test',
  });
  await assert.rejects(
    () =>
      staleService.decidePairing(
        { workspaceId: boundChannel.workspaceId, ownerId: boundChannel.ownerId },
        boundChannel.id,
        rejectPairing.id,
        true,
      ),
    (err: unknown) =>
      err instanceof CloudError
      && err.code === 'REVISION_CONFLICT'
      && err.status === 409
      && err.details?.errorCode === 'PAIRING_ALREADY_DECIDED'
      && err.details?.status === 'rejected',
  );
  assert.equal(boundStore._pairings.get(rejectPairing.id)?.status, 'rejected');
  assert.equal(boundStore._channels.get(boundChannel.id)?.config.allowedSenders.includes('ou_collab_carol'), false);

  const expiredPairing = await boundStore.createPairing({
    channelId: boundChannel.id,
    kind: 'pairing_request',
    code: 'EXP12345',
    role: 'collaborator',
    externalSenderId: 'ou_collab_dave',
    externalSenderName: 'Dave',
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  });
  const ownerExpired = await boundRouter.handleInbound(updatedChannel, {
    channelId: boundChannel.id,
    platform: 'feishu',
    eventId: 'ev_owner_expired',
    chatId: 'oc_dm_owner',
    threadKey: 'oc_dm_owner',
    senderId: 'ou_bound_owner',
    chatType: 'dm',
    isMentioned: true,
    messageId: 'om_owner_card_3',
    text: '',
    interactionAction: { kind: 'pairing_approve', targetId: expiredPairing.id, sessionId: 'zh' },
  }, { dryRun: false });
  assert.equal(ownerExpired.handled, true);
  assert.equal(boundStore._pairings.get(expiredPairing.id)?.status, 'expired');
  assert.equal(boundStore._channels.get(boundChannel.id)?.config.allowedSenders.includes('ou_collab_dave'), false);
});

test('OPEND-8931: Feishu, Discord, and Slack adapters render and parse pairing_approve / pairing_reject callbacks preserving messageId', async () => {
  const sampleMsg: OutboundChannelMessage = {
    chatId: 'dm_1',
    title: 'New collaborator access request',
    subtitle: 'Odi Bot · Workspace: Team Alpha',
    text: 'Bob requested access.',
    forceCard: true,
    actions: [
      { id: 'pair_1', label: 'Approve', kind: 'pairing_approve', sessionId: 'en' },
      { id: 'pair_1', label: 'Reject', kind: 'pairing_reject', sessionId: 'en' },
    ],
  };

  // 1. Feishu card payload + callback parse
  const feishuCard = buildFeishuCardPayload(sampleMsg);
  const feishuCardJson = JSON.stringify(feishuCard);
  assert.ok(feishuCardJson.includes('pairing_approve'));
  assert.ok(feishuCardJson.includes('pairing_reject'));
  const feishuInbound = parseFeishuEventPayload(
    makeChannelFixture({ platform: 'feishu' }),
    {
      schema: '2.0',
      header: { event_id: 'ev_f_pair_1', event_type: 'card.action.trigger' },
      event: {
        operator: { open_id: 'ou_bound_owner' },
        context: { open_chat_id: 'oc_dm_1', open_message_id: 'om_card_99' },
        action: { value: { kind: 'pairing_approve', targetId: 'pair_1', sessionId: 'en', locale: 'en' } },
      },
    },
  );
  assert.equal(feishuInbound?.messageId, 'om_card_99');
  assert.equal(feishuInbound?.contextMeta?.locale, 'en');
  assert.deepEqual(feishuInbound?.interactionAction, {
    kind: 'pairing_approve',
    targetId: 'pair_1',
    sessionId: 'en',
  });

  // 2. Discord components + live Gateway WS INTERACTION_CREATE parse preserving sourceMessageId
  const discordPayload = buildDiscordMessagePayload(sampleMsg);
  const discordJson = JSON.stringify(discordPayload);
  assert.ok(discordJson.includes('pairing_approve:en:pair_1'));
  assert.ok(discordJson.includes('pairing_reject:en:pair_1'));

  const OriginalWebSocket = globalThis.WebSocket;
  const sockets: FakeSocket[] = [];
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor(_url: string) {
      super();
      sockets.push(this);
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send() {}
    close() {}
  }
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;

  try {
    const discordInbounds: InboundChannelEvent[] = [];
    const discordTransport = await discordAdapter.startTransport!(
      makeChannelFixture({ platform: 'discord', credentials: { botToken: 'tok-dc' } }),
      { onInbound: async (ev) => { discordInbounds.push(ev); } },
      {
        fetchImpl: (async (url) => {
          if (String(url).includes('/gateway/bot')) {
            return Response.json({ url: 'wss://gateway.discord.test' });
          }
          return Response.json({ ok: true });
        }) as typeof fetch,
      },
    );
    await new Promise((r) => setTimeout(r, 15));
    const dcWs = sockets.at(-1)!;
    dcWs.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        op: 0,
        t: 'INTERACTION_CREATE',
        d: {
          id: 'int_dc_1',
          token: 'int_tok_1',
          type: 3,
          channel_id: 'dc_dm_1',
          message: { id: 'dc_msg_77' },
          user: { id: makeSyntheticSnowflake('123456', '789012', '345678'), username: 'owner' },
          data: { component_type: 2, custom_id: 'pairing_reject:en:pair_1' },
        },
      }),
    }));
    await new Promise((r) => setTimeout(r, 15));
    await discordTransport.stop();
    assert.equal(discordInbounds[0]?.contextMeta?.sourceMessageId, 'dc_msg_77');
    assert.deepEqual(discordInbounds[0]?.interactionAction, {
      kind: 'pairing_reject',
      targetId: 'pair_1',
      sessionId: 'en',
    });

    // 3. Slack blocks + live Socket Mode interactive parse preserving messageId (msg.ts)
    const slackBlocks = buildSlackBlocks(sampleMsg);
    const slackJson = JSON.stringify(slackBlocks);
    assert.ok(slackJson.includes('pairing_approve'));
    assert.ok(slackJson.includes('pairing_reject'));

    const slackInbounds: InboundChannelEvent[] = [];
    const slackTransport = await slackAdapter.startTransport!(
      makeChannelFixture({ platform: 'slack', credentials: { botToken: 'xoxb-1', appToken: 'xapp-1' } }),
      { onInbound: async (ev) => { slackInbounds.push(ev); } },
      {
        fetchImpl: (async (url) => {
          if (String(url).endsWith('/apps.connections.open')) {
            return Response.json({ ok: true, url: 'wss://slack.example.test/ws' });
          }
          if (String(url).endsWith('/auth.test')) {
            return Response.json({ ok: true, user_id: 'U_BOT', user: 'odi' });
          }
          return Response.json({ ok: true });
        }) as typeof fetch,
      },
    );
    await new Promise((r) => setTimeout(r, 15));
    const slWs = sockets.at(-1)!;
    slWs.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({
        envelope_id: 'env_sl_1',
        type: 'interactive',
        payload: {
          user: { id: 'U_OWNER', username: 'owner' },
          channel: { id: 'D_DM_1' },
          message: { ts: '1700000000.000100' },
          actions: [
            {
              value: JSON.stringify({ kind: 'pairing_approve', targetId: 'pair_1', sessionId: 'en', locale: 'en' }),
            },
          ],
        },
      }),
    }));
    await new Promise((r) => setTimeout(r, 15));
    await slackTransport.stop();
    assert.equal(slackInbounds[0]?.messageId, '1700000000.000100');
    assert.deepEqual(slackInbounds[0]?.interactionAction, {
      kind: 'pairing_approve',
      targetId: 'pair_1',
      sessionId: 'en',
    });
  } finally {
    globalThis.WebSocket = OriginalWebSocket;
  }
});

test('OPEND-8931: Discord and Slack proactively open Owner DM channel when no prior DM session exists, and fail-open on DM push error', async () => {
  // Discord proactive DM via POST /users/@me/channels
  const discordChannel = makeChannelFixture({
    id: 'ch_discord_bound',
    platform: 'discord',
    workspaceName: 'Team Basic',
    credentials: { botToken: 'tok-discord-1' },
    config: normalizeChannelConfig('discord', {
      accessPolicy: 'pairing',
      allowedSenders: [makeSyntheticSnowflake('111222', '333444', '555666')],
      collaboratorSenders: [],
    }),
  });
  const discordCalls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const discordRouter = createChannelRouter({
    store: createRichMemoryChannelStore([discordChannel]),
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' && init.body.trim()
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
      discordCalls.push({ method, url, body });
      if (url.endsWith('/users/@me/channels')) {
        return Response.json({ id: 'dm_channel_owner_99' });
      }
      return Response.json({ id: 'msg_1' });
    },
  });
  const discordRes = await discordRouter.handleInbound(discordChannel, {
    channelId: discordChannel.id,
    platform: 'discord',
    eventId: 'ev_dc_1',
    chatId: 'dm_requester',
    threadKey: 'dm_requester',
    senderId: makeSyntheticSnowflake('999888', '777666', '555444'),
    senderName: 'GuestDev',
    chatType: 'dm',
    isMentioned: true,
    text: 'hello bot',
  }, { dryRun: false });
  assert.equal(discordRes.handled, false);
  assert.equal(discordRes.ignoredReason, 'pairing_required');
  assert.ok(discordCalls.some((c) => c.url.endsWith('/users/@me/channels') && c.body?.recipient_id === makeSyntheticSnowflake('111222', '333444', '555666')));
  assert.ok(discordCalls.some((c) => c.url.endsWith('/channels/dm_channel_owner_99/messages')));

  // Slack fail-open when conversations.open fails -> requester still gets pairing code card
  const slackChannel = makeChannelFixture({
    id: 'ch_slack_bound',
    platform: 'slack',
    workspaceName: 'Team Basic',
    credentials: { botToken: 'xoxb-1', appToken: 'xapp-1' },
    config: normalizeChannelConfig('slack', {
      accessPolicy: 'pairing',
      allowedSenders: ['U_OWNER_1'],
      collaboratorSenders: [],
    }),
  });
  const slackRouter = createChannelRouter({
    store: createRichMemoryChannelStore([slackChannel]),
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith('/conversations.open')) {
        return Response.json({ ok: false, error: 'cant_dm_bot' }, { status: 200 });
      }
      return Response.json({ ok: true, ts: '1700000001.000100' });
    },
  });
  const slackRes = await slackRouter.handleInbound(slackChannel, {
    channelId: slackChannel.id,
    platform: 'slack',
    eventId: 'ev_sl_1',
    chatId: 'D_GUEST_1',
    threadKey: 'D_GUEST_1',
    senderId: 'U_GUEST_1',
    senderName: 'GuestSlack',
    chatType: 'dm',
    isMentioned: true,
    text: 'hello slack',
  }, { dryRun: false });
  assert.equal(slackRes.handled, false);
  assert.equal(slackRes.ignoredReason, 'pairing_required');
  assert.equal(slackRes.replies.length, 1);
  assert.ok(slackRes.replies[0]?.links?.some((l) => l.url.includes('/settings/channels?channelId=ch_slack_bound&pairingCode=')));
});

test('OPEND-8931: Discord owner guild session never receives pairing approval card; failed owner push releases dedup for retry', async () => {
  const ownerId = makeSyntheticSnowflake('111222', '333444', '555666');
  const discordChannel = makeChannelFixture({
    id: 'ch_discord_guild_guard',
    platform: 'discord',
    workspaceName: 'Team Basic',
    credentials: { botToken: 'tok-discord-guild' },
    config: normalizeChannelConfig('discord', {
      accessPolicy: 'pairing',
      allowedSenders: [ownerId],
      collaboratorSenders: [],
    }),
  });
  const store = createRichMemoryChannelStore([discordChannel]);
  // Seed a prior Discord guild session where externalThreadKey === externalChatId and chatType is absent/group.
  await store.upsertSession({
    channelId: discordChannel.id,
    externalChatId: 'guild_public_chan_99',
    externalThreadKey: 'guild_public_chan_99',
    externalSenderId: ownerId,
    externalSenderName: 'Owner',
    superAgentChatId: 'chat_guild_1',
    contextMeta: { guildId: 'guild_1' },
  });

  let dmOpenCalls = 0;
  let dmSendAttempts = 0;
  const sentUrls: string[] = [];
  const router = createChannelRouter({
    store,
    coordinator: createLocalChannelCoordinator(),
    runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (input) => {
      const url = String(input);
      sentUrls.push(url);
      if (url.endsWith('/users/@me/channels')) {
        dmOpenCalls += 1;
        // Fail the first owner DM push to verify dedup is released and retry succeeds on the second DM.
        if (dmOpenCalls === 1) {
          return Response.json({ message: 'temporary error' }, { status: 503 });
        }
        return Response.json({ id: 'dm_private_owner_42' });
      }
      if (url.endsWith('/channels/dm_private_owner_42/messages')) {
        dmSendAttempts += 1;
      }
      return Response.json({ id: 'msg_ok' });
    },
  });

  const requesterId = makeSyntheticSnowflake('888777', '666555', '444333');
  // 1st attempt: owner DM push fails -> must NOT post to guild_public_chan_99, and requester gets non-notified fallback copy.
  const first = await router.handleInbound(discordChannel, {
    channelId: discordChannel.id,
    platform: 'discord',
    eventId: 'ev_dc_guild_1',
    chatId: 'dm_requester_1',
    threadKey: 'dm_requester_1',
    senderId: requesterId,
    senderName: 'GuestOne',
    chatType: 'dm',
    isMentioned: true,
    text: 'hello',
  }, { dryRun: false });
  assert.equal(first.ignoredReason, 'pairing_required');
  assert.equal(sentUrls.some((u) => u.includes('guild_public_chan_99')), false, 'Must never leak owner pairing card to a Discord guild channel');
  assert.equal(dmSendAttempts, 0);
  assert.equal(first.replies[0]?.text.includes('notified'), false, 'Failed owner push must not claim owner was notified');

  // 2nd attempt: dedup key was released after failure, so owner DM push retries and succeeds via private DM channel.
  const second = await router.handleInbound(discordChannel, {
    channelId: discordChannel.id,
    platform: 'discord',
    eventId: 'ev_dc_guild_2',
    chatId: 'dm_requester_1',
    threadKey: 'dm_requester_1',
    senderId: requesterId,
    senderName: 'GuestOne',
    chatType: 'dm',
    isMentioned: true,
    text: 'hello again',
  }, { dryRun: false });
  assert.equal(second.ignoredReason, 'pairing_required');
  assert.equal(sentUrls.some((u) => u.includes('guild_public_chan_99')), false);
  assert.equal(dmOpenCalls, 2);
  assert.equal(dmSendAttempts, 1, 'Retry after failed first push must deliver the approval card to private DM');
  assert.ok(second.replies[0]?.text.includes('approval request'), 'Succeeded retry should reflect owner notification');
});

test('Feishu group access requests and retry tokens stay scoped to the initiating sender', async () => {
  const channel = makeChannelFixture({
    config: normalizeChannelConfig('feishu', { accessPolicy: 'pairing', allowedSenders: ['ou_owner'] }),
  });
  const messages: Record<string, unknown>[] = [];
  const coordinator = createLocalChannelCoordinator();
  const router = createChannelRouter({
    store: createRichMemoryChannelStore([channel]), coordinator, runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (url, init) => {
      if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'test' });
      messages.push(JSON.parse(String(init?.body)));
      return Response.json({ code: 0, data: { message_id: 'om_ok' } });
    },
  });
  const event = {
    platform: 'feishu', channelId: channel.id, chatId: 'oc_group', threadKey: 'oc_group:om_root',
    senderId: 'ou_member', eventId: 'ev_1', chatType: 'group', isMentioned: true, text: '帮我画海报',
  } as const;
  await router.handleInbound(channel, event);
  assert.deepEqual(messages.map((m) => m.receive_id), ['ou_owner', 'ou_member']);
  assert.doesNotMatch(String(messages[0]?.content), /去创建我的 Odi/);
  assert.match(String(messages[1]?.content), /去创建我的 Odi/);
  assert.doesNotMatch(String(messages[1]?.content), /pairing_approve|pairingCode/);
  await router.handleConcurrencyLimited(channel, event);
  const id = String(messages.at(-1)?.content).match(/"targetId":"([^"]+)"/)?.[1];
  assert.ok(id);
  const action = { kind: 'retry', targetId: id } as const;
  const click = { ...event, text: '', interactionAction: action };
  const denied = await router.handleInbound(channel, { ...click, senderId: 'ou_other', eventId: 'ev_2' });
  assert.equal(denied.ignoredReason, 'forbidden');
  const allowed = await router.handleInbound(channel, { ...click, eventId: 'ev_3' });
  assert.equal(allowed.ignoredReason, 'pairing_required');
  const duplicate = await router.handleInbound(channel, { ...click, eventId: 'ev_4' });
  assert.equal(duplicate.ignoredReason, 'forbidden');
});

test('Feishu publication requests notify the owner privately once and do not publish', async () => {
  const channel = makeChannelFixture({
    config: normalizeChannelConfig('feishu', { accessPolicy: 'open', allowedSenders: ['ou_owner'], allowWebDeploy: true }),
  });
  const messages: Record<string, unknown>[] = [];
  const router = createChannelRouter({
    store: createRichMemoryChannelStore([channel]), coordinator: createLocalChannelCoordinator(), runner: makeStubRunner(),
    publicOrigin: 'https://cloud.example.test',
    fetchImpl: async (url, init) => {
      if (String(url).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'test' });
      messages.push(JSON.parse(String(init?.body)));
      return Response.json({ code: 0, data: { message_id: 'om_ok' } });
    },
  });
  for (const kind of ['request_publish', 'deploy'] as const) {
    const click = parseFeishuEventPayload(channel, {
      header: { event_id: kind, event_type: 'card.action.trigger' },
      event: { operator: { open_id: 'ou_member' }, context: { open_chat_id: 'oc_group' },
        action: { value: { kind, sessionId: 'chat_1', targetId: 'chat_1', locale: 'zh-CN' } } },
    });
    assert.ok(click);
    await router.handleInbound(channel, click);
  }
  assert.deepEqual(messages.map((m) => m.receive_id), ['ou_owner', 'ou_member', 'ou_member']);
  assert.match(String(messages[0]?.content), /发布上线/);
  assert.match(String(messages[0]?.content), /agent\/chat_1/);
  assert.match(String(messages[1]?.content), /已通知 Odi 拥有者/);
  assert.doesNotMatch(String(messages[1]?.content), /agent\/chat_1|发布上线/);
  assert.match(String(messages[2]?.content), /未发送新通知/);
});

for (const scenario of ['success', 'decline', 'failed', 'no-url', 'dm-failed', 'revoked'] as const) {
  test(`Feishu browser approval and requester receipt: ${scenario}`, async () => {
    const origin = 'https://studio.example.test';
    const channel = makeChannelFixture({
      config: normalizeChannelConfig('feishu', { accessPolicy: 'open', allowedSenders: ['ou_owner'], allowWebDeploy: true }),
    });
    const store = createRichMemoryChannelStore([channel]);
    const coordinator = createLocalChannelCoordinator();
    const approvals = new PublishApprovals(new LocalPublishApprovalStore());
    const url = 'https://play.example.test/games/arcade';
    let changes = 0;
    const { channelDeploy: deploy } = createCloudChannelAdapters({
      cloudBridgeEnabled: false, loadBridge: async () => { throw new Error('unused'); },
      resolveChannelSession: () => undefined, resolveTrackingActor: async () => undefined,
      authMode: 'oidc', authStore: { findMembership: async () => ({ role: 'owner' }) as never },
      assets: { openAssetVersionFile: async () => { throw new Error('unused'); } },
      publishApprovals: approvals, appOrigin: origin,
      publication: {
        change: async (_actor, project, action) => {
          assert.equal(project, 'project-1');
          assert.equal(action, 'publish');
          changes++;
          return { publication: { status: scenario === 'failed' ? 'failed' : 'published', url: scenario === 'no-url' ? null : url } };
        },
        status: async () => ({}),
      },
    });
    const bodies: string[] = [];
    const router = createChannelRouter({
      coordinator, store, deploy, publicOrigin: origin,
      runner: { ...makeStubRunner(), getChat: async () => ({
        chatId: 'chat-1', state: 'idle', assistantText: '', approvals: [],
        artifacts: [{ id: 'a', kind: 'game-project', title: 'Arcade', projectId: 'project-1' }],
      }) },
      fetchImpl: async (path, init) => {
        if (String(path).includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'test' });
        bodies.push(JSON.parse(String(init?.body)).content);
        return Response.json({ code: 0, data: { message_id: 'om_ok' } });
      },
    });
    const click = async (id: string, sender: string, kind: string, targetId: string) => {
      const event = parseFeishuEventPayload(channel, {
        header: { event_id: id, event_type: 'card.action.trigger' },
        event: { operator: { open_id: sender }, context: { open_chat_id: 'oc_chat' },
          action: { value: { kind, sessionId: 'chat-1', targetId, locale: 'zh-CN' } } },
      });
      assert.ok(event);
      return router.handleInbound(channel, event);
    };
    await click('one', 'ou_requester', 'request_publish', 'chat-1');
    const target = bodies[0]?.match(/"targetId":"(review:[a-f0-9-]+)"/)?.[1];
    assert.ok(target);
    const result = await click('two', 'ou_owner', 'deploy', target);
    const approvalUrl = result.replies[0]?.links?.[0]?.url;
    assert.ok(approvalUrl);
    assert.equal(changes, 0);
    const recipients: string[] = [];
    const app = publishApprovalRoutes(approvals, async (c, next) => {
      c.set('auth', {
        userId: channel.ownerId, workspaceId: channel.workspaceId, authMode: 'oidc',
        authMethod: 'session_cookie', role: 'owner', scopes: ['projects:write', 'mcp:tools'],
      });
      await next();
    }, origin, (id, record) => completeFeishuPublication(id, record, {
      coordinator, store, deploy, adapter: { sendMessage: async (_, msg) => {
        recipients.push(msg.chatId);
        assert.equal(msg.contextMeta?.receiveIdType, 'open_id');
        assert.equal(msg.links?.[0]?.url, url);
        assert.ok(msg.text.includes(url));
        assert.equal(msg.title, '作品已上线');
        if (scenario === 'dm-failed') throw new Error('DM unavailable');
        return { messageId: 'sent' };
      } },
    }));
    if (scenario === 'revoked') store._channels.set(channel.id, { ...channel, enabled: false });
    const decide = () => app.request(approvalUrl.replace('/publish-approval', ''), {
      method: 'POST',
      headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' },
      body: new URLSearchParams({ decision: scenario === 'decline' ? 'decline' : 'approve' }),
    });
    const response = await decide();
    assert.equal(response.status, scenario === 'failed' || scenario === 'revoked' ? 409 : 200);
    const html = await response.text();
    if (scenario === 'success') assert.match(html, /sent to the requester/);
    if (scenario === 'dm-failed' || scenario === 'no-url') assert.match(html, /manually/);
    assert.ok((await decide()).status >= 400);
    assert.equal(changes, scenario === 'decline' || scenario === 'revoked' ? 0 : 1);
    assert.deepEqual(recipients, scenario === 'success' || scenario === 'dm-failed' ? ['ou_requester'] : []);
  });
}
