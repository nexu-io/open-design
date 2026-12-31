import { randomUUID } from 'node:crypto';
import {
  CHANNEL_PLATFORM_CATALOG,
  normalizeChannelConfig,
  type ChannelCreateInput,
  type ChannelCredentialsInput,
  type ChannelOwnerClaimCode,
  type ChannelPairingRecord,
  type ChannelSimulateInput,
  type ChannelSimulateResult,
  type ChannelSummary,
  type ChannelTestResult,
  type ChannelUpdateInput,
  type FeishuRegistrationBeginInput,
  type FeishuRegistrationBeginResult,
  type FeishuRegistrationPollResult,
} from '../../shared/channels.ts';
import { CloudError } from '../contracts/errors.ts';
import { recordChannelBotTest, recordChannelPairing } from '../observability/metrics.ts';
import { getChannelAdapter } from './adapters/index.ts';
import { createChannelBotBindingGuard } from './service-bot-binding.ts';
import { generateFeishuOwnerCode, generatePairingCode, maskChannelCredentials } from './crypto.ts';
import { enrichChannelTestFailure } from './error-presenter.ts';
import {
  classifyChannelBotTestErrorReason,
  logChannelStructured,
} from './observability.ts';
import {
  beginFeishuAppRegistration,
  createMemoryFeishuRegistrationStore,
  pollFeishuAppRegistration,
  type FeishuRegistrationStorePort,
} from './feishu-registration.ts';
import type { ChannelGatewayManager } from './gateway-manager.ts';
import type { ChannelRouter } from './router.ts';
import {
  CHANNEL_CREDENTIAL_FIELDS,
  CHANNEL_PLATFORM_BY_ID,
  CHANNEL_SLASH_COMMANDS,
  hasBoundChannelOwner,
  isBoundChannelOwner,
  isChannelPlatform,
  isChannelTransport,
  type ChannelCoordinatorPort,
  type ChannelOwner,
  type ChannelStorePort,
  type DecryptedChannel,
} from './types.ts';

function normalizeAndValidateChannelConfig(
  platform: DecryptedChannel['platform'],
  rawConfig: Parameters<typeof normalizeChannelConfig>[1],
) {
  const config = normalizeChannelConfig(platform, rawConfig);
  return config;
}

function sanitizeCredentials(input: unknown): ChannelCredentialsInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const raw = input as Record<string, unknown>;
  const out: ChannelCredentialsInput = {};
  for (const field of CHANNEL_CREDENTIAL_FIELDS) {
    const val = raw[field];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0 && trimmed.length <= 4096) {
        out[field] = trimmed;
      }
    }
  }
  return out;
}

function summarizeChannel(
  channel: DecryptedChannel,
  ownerClaimCode?: ChannelOwnerClaimCode | null,
  workspaceNameOverride?: string | null,
): ChannelSummary {
  const workspaceName = channel.workspaceName?.trim() || workspaceNameOverride?.trim() || null;
  return {
    id: channel.id,
    workspaceId: channel.workspaceId,
    ...(workspaceName ? { workspaceName } : {}),
    ownerId: channel.ownerId,
    platform: channel.platform,
    name: channel.name,
    enabled: channel.enabled,
    transport: channel.transport,
    config: channel.config,
    credentials: maskChannelCredentials(channel.credentials),
    hasWebhookSecret: false,
    webhookUrl: '',
    botIdentity: channel.botIdentity,
    status: channel.status,
    lastError: channel.lastError,
    lastConnectedAt: channel.lastConnectedAt,
    lastEventAt: channel.lastEventAt,
    ...(ownerClaimCode ? { ownerClaimCode } : {}),
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  };
}

const OWNER_CLAIM_TTL_MS = 24 * 60 * 60 * 1000;

export type ChannelServiceDeps = {
  store: ChannelStorePort;
  coordinator: ChannelCoordinatorPort;
  router: ChannelRouter;
  gateway?: ChannelGatewayManager;
  feishuRegistrationStore?: FeishuRegistrationStorePort;
  publicOrigin: string;
  fetchImpl?: typeof fetch;
  cloudMode?: boolean;
  /** Optional fail-closed guard invoked on credential read/write endpoints when KEK is absent. */
  assertEncryptionReady?: () => void;
  /** Optional workspace name lookup for channel cards and duplicate-bot conflict hints. */
  resolveWorkspaceName?: (workspaceId: string) => Promise<string | null>;
  /** Optional membership check ensuring conflict hints only disclose workspace names the caller belongs to. */
  hasWorkspaceMembership?: (workspaceId: string, userId: string) => Promise<boolean>;
};

export function createChannelService(deps: ChannelServiceDeps) {
  const { store, coordinator, router, assertEncryptionReady } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cloudMode = deps.cloudMode ?? false;
  const feishuRegistrationStore = deps.feishuRegistrationStore ?? createMemoryFeishuRegistrationStore();
  const assertPlatformAllowed = (platform: DecryptedChannel['platform']) => {
    if (cloudMode && !(['feishu', 'discord', 'slack'] as const).includes(platform as 'feishu' | 'discord' | 'slack')) {
      logChannelStructured('warn', {
        component: 'channels-service',
        event: 'channel_platform_disabled',
        platform,
        error_code: 'PLATFORM_DISABLED_IN_CLOUD',
        reason: 'platform_disabled',
      });
      throw new CloudError('FORBIDDEN', 'PLATFORM_DISABLED_IN_CLOUD', { status: 403 });
    }
  };

  const OWNER_CLAIM_PAIRING_SCAN_LIMIT = 100;
  const CREATE_BOT_PROBE_TIMEOUT_MS = 3_000;

  async function probeInitialBotIdentity(
    draft: DecryptedChannel,
  ): Promise<DecryptedChannel['botIdentity']> {
    // Resolve Discord botId eagerly on create so the 1-click server invite link renders immediately on the saved card.
    if (draft.platform !== 'discord' || !draft.credentials.botToken) {
      return null;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const probe = await Promise.race([
        getChannelAdapter('discord').testConnection(draft, fetchImpl),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), CREATE_BOT_PROBE_TIMEOUT_MS);
          if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
            (timer as unknown as { unref: () => void }).unref();
          }
        }),
      ]);
      return probe && probe.ok && probe.botIdentity ? probe.botIdentity : null;
    } catch {
      // fail-open: gateway READY will populate botIdentity on connect if initial probe fails.
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function expireUnboundOwnerClaimCodes(channelId: string, exceptCode?: string): Promise<void> {
    if (typeof store.listPairings !== 'function' || typeof store.updatePairingStatus !== 'function') {
      return;
    }
    try {
      const pairings = await store.listPairings(channelId, OWNER_CLAIM_PAIRING_SCAN_LIMIT);
      const stale = pairings.filter(
        (p) =>
          p.kind === 'pairing_request'
          && p.role === 'owner' && p.code !== exceptCode
          && !p.externalSenderId
          && p.status === 'pending',
      );
      await Promise.all(
        stale.map((p) =>
          store.updatePairingStatus(channelId, p.id, 'expired').catch(() => {
            // fail-open: router also blocks owner claim codes once an owner is bound.
          }),
        ),
      );
    } catch {
      // fail-open: router also enforces single-owner claim guard.
    }
  }

  async function findActiveOwnerClaimCode(channel: DecryptedChannel): Promise<ChannelOwnerClaimCode | null> {
    if (
      (channel.platform !== 'feishu' && channel.config.accessPolicy !== 'pairing')
      || hasBoundChannelOwner(channel.config)
      || typeof store.listPairings !== 'function'
    ) {
      return null;
    }
    try {
      const pairings = await store.listPairings(channel.id, OWNER_CLAIM_PAIRING_SCAN_LIMIT);
      const now = Date.now();
      const active = pairings.find(
        (p) =>
          p.kind === 'pairing_request'
          && p.role === 'owner'
          && !p.externalSenderId
          && p.status === 'pending'
          && Date.parse(p.expiresAt) > now,
      );
      return active ? { code: active.code, expiresAt: active.expiresAt } : null;
    } catch {
      // fail-open: owner claim code badge lookup must not break channel listing.
      return null;
    }
  }

  async function ensureOwnerClaimCode(channel: DecryptedChannel): Promise<ChannelOwnerClaimCode | null> {
    if (
      (channel.platform !== 'feishu' && channel.config.accessPolicy !== 'pairing')
      || hasBoundChannelOwner(channel.config)
      || typeof store.createPairing !== 'function'
    ) {
      return null;
    }
    try {
      if (channel.platform === 'feishu' && store.ensureFeishuOwnerCode) {
        const code = await store.ensureFeishuOwnerCode(channel, OWNER_CLAIM_TTL_MS);
        return code ? { code: code.code, expiresAt: code.expiresAt } : null;
      }
      const pairing = await store.createPairing({
        channelId: channel.id,
        kind: 'pairing_request',
        code: channel.platform === 'feishu' ? generateFeishuOwnerCode() : generatePairingCode(8),
        externalSenderId: null,
        externalSenderName: 'Owner',
        role: 'owner',
        expiresAt: new Date(Date.now() + OWNER_CLAIM_TTL_MS).toISOString(),
      });
      return { code: pairing.code, expiresAt: pairing.expiresAt };
    } catch {
      // fail-open: channel creation still succeeds if optional owner claim code generation fails.
      return null;
    }
  }

  const {
    resolveWorkspaceLabel,
    assertBotAvailableForOwner,
    handleUniqueBotRaceError,
  } = createChannelBotBindingGuard({
    store,
    resolveWorkspaceName: deps.resolveWorkspaceName,
    hasWorkspaceMembership: deps.hasWorkspaceMembership,
  });

  const feishuRegDeps = {
    registrationStore: feishuRegistrationStore,
    channelStore: store,
    coordinator,
    fetchImpl,
    summarizeChannel: (channel: DecryptedChannel, ownerClaimCode?: ChannelOwnerClaimCode | null) =>
      summarizeChannel(channel, ownerClaimCode),
    resolveWorkspaceLabel,
    assertBotAvailable: assertBotAvailableForOwner,
    handleUniqueBotRaceError,
    findActiveOwnerClaimCode,
    ensureOwnerClaimCode,
  };

  async function requireOwned(owner: ChannelOwner, id: string): Promise<DecryptedChannel> {
    assertEncryptionReady?.();
    const channel = await store.getByOwner(owner, id);
    if (!channel) {
      throw new CloudError('NOT_FOUND', 'Channel not found.', { status: 404 });
    }
    return channel;
  }

  return {
    async list(owner: ChannelOwner) {
      assertEncryptionReady?.();
      const rows = await store.listByOwner(owner);
      const fallbackWorkspaceName = rows.some((row) => !row.workspaceName)
        ? await resolveWorkspaceLabel(owner.workspaceId)
        : null;
      const channels = await Promise.all(
        rows.map(async (row) => summarizeChannel(row, await findActiveOwnerClaimCode(row), fallbackWorkspaceName)),
      );
      return {
        channels,
        platforms: CHANNEL_PLATFORM_CATALOG,
        slashCommands: CHANNEL_SLASH_COMMANDS,
      };
    },

    async get(owner: ChannelOwner, id: string): Promise<{ channel: ChannelSummary }> {
      const channel = await requireOwned(owner, id);
      const wsName = await resolveWorkspaceLabel(channel.workspaceId, channel.workspaceName);
      return { channel: summarizeChannel(channel, await findActiveOwnerClaimCode(channel), wsName) };
    },

    async beginFeishuRegistration(
      owner: ChannelOwner,
      input: FeishuRegistrationBeginInput = {},
    ): Promise<FeishuRegistrationBeginResult> {
      assertEncryptionReady?.();
      assertPlatformAllowed('feishu');
      return beginFeishuAppRegistration(feishuRegDeps, owner, input);
    },

    async pollFeishuRegistration(
      owner: ChannelOwner,
      registrationId: string,
    ): Promise<FeishuRegistrationPollResult> {
      assertEncryptionReady?.();
      assertPlatformAllowed('feishu');
      return pollFeishuAppRegistration(feishuRegDeps, owner, registrationId);
    },

    async create(owner: ChannelOwner, input: ChannelCreateInput): Promise<{
      channel: ChannelSummary;
      ownerClaimCode?: string;
      ownerClaimExpiresAt?: string;
    }> {
      assertEncryptionReady?.();
      if (!isChannelPlatform(input.platform)) {
        throw new CloudError('INVALID_ARGUMENT', 'Unsupported channel platform.', { status: 400 });
      }
      assertPlatformAllowed(input.platform);
      const spec = CHANNEL_PLATFORM_BY_ID[input.platform];
      const transport = input.transport && isChannelTransport(input.transport) && spec.supportedTransports.includes(input.transport)
        ? input.transport
        : spec.defaultTransport;
      const name = (typeof input.name === 'string' && input.name.trim() ? input.name.trim() : spec.name).slice(0, 80);
      const config = normalizeAndValidateChannelConfig(input.platform, input.platform === 'feishu'
        ? { accessPolicy: 'open', ...input.config, ownerSenderId: null, ownerBindingId: undefined,
            paidGenerationPolicy: input.config?.paidGenerationPolicy ?? 'auto' }
        : input.config);
      const credentials = sanitizeCredentials(input.credentials);
      const enabled = typeof input.enabled === 'boolean' ? input.enabled : true;

      const channelId = randomUUID();
      const nowIso = new Date().toISOString();
      const initialBotIdentity = await probeInitialBotIdentity({
        id: channelId,
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        platform: input.platform,
        name,
        enabled,
        transport,
        config,
        credentialsKeyVersion: 1,
        credentialsEncrypted: '',
        webhookSecretHash: null,
        botIdentity: null,
        status: 'disconnected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        credentials,
      });

      const botUniqueKey = await assertBotAvailableForOwner(owner, input.platform, credentials, initialBotIdentity);

      let created: DecryptedChannel;
      try {
        created = await store.create({
          id: channelId,
          workspaceId: owner.workspaceId,
          ownerId: owner.ownerId,
          platform: input.platform,
          name,
          enabled,
          transport,
          config,
          credentials,
          webhookSecretHash: null,
          botIdentity: initialBotIdentity,
          botUniqueKey,
        });
      } catch (error) {
        await handleUniqueBotRaceError(error, owner, input.platform, credentials, initialBotIdentity);
        throw error;
      }

      const ownerClaim = await ensureOwnerClaimCode(created);
      const wsName = await resolveWorkspaceLabel(created.workspaceId, created.workspaceName);
      await coordinator.publishSync({ channelId: created.id, action: enabled ? 'reload' : 'stop' });
      return {
        channel: summarizeChannel(created, ownerClaim, wsName),
        ...(ownerClaim ? { ownerClaimCode: ownerClaim.code, ownerClaimExpiresAt: ownerClaim.expiresAt } : {}),
      };
    },

    async update(owner: ChannelOwner, id: string, input: ChannelUpdateInput): Promise<{ channel: ChannelSummary }> {
      const current = await requireOwned(owner, id);
      const spec = CHANNEL_PLATFORM_BY_ID[current.platform];
      assertPlatformAllowed(current.platform);
      const nextTransport = input.transport && isChannelTransport(input.transport) && spec.supportedTransports.includes(input.transport)
        ? input.transport
        : current.transport;
      const nextConfig = input.config
        ? normalizeAndValidateChannelConfig(current.platform, { ...current.config, ...input.config })
        : { ...current.config };
      const incomingCreds = sanitizeCredentials(input.credentials);
      const mergedCreds = Object.keys(incomingCreds).length > 0
        ? { ...current.credentials, ...incomingCreds }
        : undefined;


      const nextName = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 80) : undefined;
      const nextEnabled = typeof input.enabled === 'boolean' ? input.enabled : current.enabled;
      const effectiveCreds = mergedCreds ?? current.credentials;
      const resetOwner = current.platform === 'feishu' && ((['appId', 'appSecret'] as const).some(
        key => effectiveCreds[key] !== current.credentials[key],
      ) || current.config.domain !== nextConfig.domain);
      const target = current.platform === 'feishu' ? current.config.ownerRecoverySenderId : undefined;
      const removedTarget = !!target && (!nextConfig.allowedSenders.includes(target)
        || !nextConfig.collaboratorSenders?.includes(target));
      if (current.platform === 'feishu') {
        const legacyOwner = current.config.accessPolicy === 'open' ? null : current.config.allowedSenders.find(id => isBoundChannelOwner(current.config, id));
        nextConfig.ownerSenderId = resetOwner ? null : current.config.ownerSenderId === undefined
          ? legacyOwner ?? null
          : current.config.ownerSenderId;
        nextConfig.ownerBindingId = resetOwner || removedTarget ? randomUUID() : current.config.ownerBindingId;
        nextConfig.ownerRecoverySenderId = resetOwner || removedTarget ? undefined : target;
        if (nextConfig.ownerSenderId) {
          nextConfig.allowedSenders = [...new Set([...nextConfig.allowedSenders, nextConfig.ownerSenderId])];
          nextConfig.collaboratorSenders = nextConfig.collaboratorSenders?.filter(id => id !== nextConfig.ownerSenderId);
        }
        if (resetOwner) {
          nextConfig.allowedSenders = [];
          nextConfig.collaboratorSenders = [];
        }
      }
      const nextBotIdentity = mergedCreds
        ? await probeInitialBotIdentity({
            ...current,
            transport: nextTransport,
            config: nextConfig,
            credentials: effectiveCreds,
            botIdentity: null,
          })
        : current.botIdentity;
      const shouldCheckUniqueness = Boolean(mergedCreds) || (nextEnabled && !current.enabled);
      const nextBotUniqueKey = shouldCheckUniqueness
        ? await assertBotAvailableForOwner(owner, current.platform, effectiveCreds, nextBotIdentity, id)
        : undefined;
      const shouldResetRuntimeError = Boolean(mergedCreds)
        || nextTransport !== current.transport
        || nextEnabled !== current.enabled;
      let updated: DecryptedChannel | null;
      try {
        updated = await store.update(owner, id, {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
          transport: nextTransport,
          config: nextConfig,
          expectedConfig: current.config,
          invalidateClaims: resetOwner ? 'all' : removedTarget ? 'owner' : undefined,
          issueOwnerCodeTtlMs: resetOwner ? OWNER_CLAIM_TTL_MS : undefined,
          ...(mergedCreds ? { credentials: mergedCreds, botIdentity: nextBotIdentity } : {}),
          ...(nextBotUniqueKey !== undefined ? { botUniqueKey: nextBotUniqueKey } : {}),
          ...(shouldResetRuntimeError
            ? { lastError: null, status: nextEnabled ? 'connecting' : 'disconnected' }
            : {}),
        });
      } catch (error) {
        await handleUniqueBotRaceError(error, owner, current.platform, effectiveCreds, nextBotIdentity, id);
        throw error;
      }
      if (!updated) {
        await requireOwned(owner, id);
        throw new CloudError('REVISION_CONFLICT', 'Channel changed. Refresh and retry.', { status: 409 });
      }

      if (updated.platform !== 'feishu' && (updated.config.accessPolicy !== 'pairing' || hasBoundChannelOwner(updated.config))) {
        await expireUnboundOwnerClaimCodes(updated.id);
      }

      if ((resetOwner || removedTarget) && !store.ensureFeishuOwnerCode) await expireUnboundOwnerClaimCodes(id);
      let ownerClaim = resetOwner && !store.ensureFeishuOwnerCode ? await ensureOwnerClaimCode(updated) : await findActiveOwnerClaimCode(updated);
      if (
        !ownerClaim
        && updated.platform !== 'feishu'
        && current.config.accessPolicy !== 'pairing'
        && updated.config.accessPolicy === 'pairing'
        && !hasBoundChannelOwner(updated.config)
      ) {
        ownerClaim = await ensureOwnerClaimCode(updated);
      }

      const nextAllowedSet = new Set(updated.config.allowedSenders);
      const removedSenders = current.config.allowedSenders.filter((sender) => !nextAllowedSet.has(sender));
      for (let i = 0; i < removedSenders.length; i += 1) {
        recordChannelPairing({ platform: updated.platform, outcome: 'unbound' });
      }
      if (removedSenders.length > 0) {
        logChannelStructured('info', {
          component: 'channels-service',
          event: 'channel_sender_unbound',
          platform: updated.platform,
          channel_id: updated.id,
          workspace_id: owner.workspaceId,
          reason: 'sender_removed',
        });
      }
      const flippedDisabled = current.enabled && !updated.enabled;
      const tightenedFromOpen = current.config.accessPolicy === 'open' && updated.config.accessPolicy !== 'open';

      if (flippedDisabled) {
        await coordinator.publishSync({
          channelId: updated.id,
          action: 'revoke',
          workspaceId: owner.workspaceId,
        });
      } else if (removedSenders.length > 0 || tightenedFromOpen) {
        if (tightenedFromOpen) {
          await coordinator.publishSync({
            channelId: updated.id,
            action: 'revoke',
            workspaceId: owner.workspaceId,
          });
        } else {
          for (const principal of removedSenders) {
            await coordinator.publishSync({
              channelId: updated.id,
              action: 'revoke',
              workspaceId: owner.workspaceId,
              principal,
            });
          }
        }
        if (updated.enabled) {
          await coordinator.publishSync({
            channelId: updated.id,
            action: 'reload',
            workspaceId: owner.workspaceId,
          });
        }
      } else {
        await coordinator.publishSync({
          channelId: updated.id,
          action: updated.enabled ? 'reload' : 'stop',
          workspaceId: owner.workspaceId,
        });
      }
      const wsName = await resolveWorkspaceLabel(updated.workspaceId, updated.workspaceName);
      return {
        channel: summarizeChannel(updated, ownerClaim, wsName),
      };
    },

    async remove(owner: ChannelOwner, id: string): Promise<{ deleted: true }> {
      const existing = await store.getByOwner(owner, id).catch(() => {
        // fail-open: pre-delete lookup is only for optional unbind telemetry; delete still executes.
        return null;
      });
      const deleted = await store.delete(owner, id);
      if (!deleted) throw new CloudError('NOT_FOUND', 'Channel not found.', { status: 404 });
      if (existing && existing.config.allowedSenders.length > 0) {
        recordChannelPairing({ platform: existing.platform, outcome: 'unbound' });
        logChannelStructured('info', {
          component: 'channels-service',
          event: 'channel_deleted_unbound',
          platform: existing.platform,
          channel_id: id,
          workspace_id: owner.workspaceId,
          reason: 'channel_deleted',
        });
      }
      await coordinator.publishSync({
        channelId: id,
        action: 'revoke',
        workspaceId: owner.workspaceId,
      });
      return { deleted: true };
    },

    async testDraft(owner: ChannelOwner, input: ChannelCreateInput): Promise<ChannelTestResult> {
      if (!isChannelPlatform(input.platform)) {
        recordChannelBotTest({ platform: String(input.platform ?? ''), outcome: 'error', reason: 'platform_disabled' });
        throw new CloudError('INVALID_ARGUMENT', 'Unsupported channel platform.', { status: 400 });
      }
      try {
        assertPlatformAllowed(input.platform);
      } catch (error) {
        recordChannelBotTest({ platform: input.platform, outcome: 'error', reason: 'platform_disabled' });
        throw error;
      }
      const spec = CHANNEL_PLATFORM_BY_ID[input.platform];
      const transport = input.transport && isChannelTransport(input.transport) && spec.supportedTransports.includes(input.transport)
        ? input.transport
        : spec.defaultTransport;
      const draft: DecryptedChannel = {
        id: '00000000-0000-0000-0000-000000000000',
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        platform: input.platform,
        name: input.name?.trim() || spec.name,
        enabled: true,
        transport,
        config: normalizeAndValidateChannelConfig(input.platform, input.config),
        credentialsKeyVersion: 1,
        credentialsEncrypted: '',
        webhookSecretHash: null,
        botIdentity: null,
        status: 'disconnected',
        lastError: null,
        lastConnectedAt: null,
        lastEventAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        credentials: sanitizeCredentials(input.credentials),
      };
      try {
        const result = enrichChannelTestFailure(
          draft.platform,
          await getChannelAdapter(draft.platform).testConnection(draft, fetchImpl),
        );
        if (result.ok) {
          recordChannelBotTest({ platform: draft.platform, outcome: 'ok', reason: 'none' });
        } else {
          const reason = classifyChannelBotTestErrorReason(result.errorCode, result.error ?? result.message);
          recordChannelBotTest({ platform: draft.platform, outcome: 'error', reason });
          logChannelStructured('warn', {
            component: 'channels-service',
            event: 'channel_bot_test_failed',
            platform: draft.platform,
            workspace_id: owner.workspaceId,
            error_code: result.errorCode ?? 'BOT_TEST_FAILED',
            reason,
          });
        }
        return result;
      } catch (error) {
        const rawErr = error instanceof Error ? error.message : String(error);
        const reason = classifyChannelBotTestErrorReason(undefined, rawErr);
        recordChannelBotTest({ platform: draft.platform, outcome: 'error', reason });
        logChannelStructured('warn', {
          component: 'channels-service',
          event: 'channel_bot_test_failed',
          platform: draft.platform,
          workspace_id: owner.workspaceId,
          error_code: 'BOT_TEST_EXCEPTION',
          reason,
        });
        throw error;
      }
    },

    async testSaved(owner: ChannelOwner, id: string): Promise<ChannelTestResult> {
      const channel = await requireOwned(owner, id);
      let rawResult: ChannelTestResult;
      try {
        rawResult = await getChannelAdapter(channel.platform).testConnection(channel, fetchImpl);
      } catch (error) {
        const rawErr = error instanceof Error ? error.message : String(error);
        const reason = classifyChannelBotTestErrorReason(undefined, rawErr);
        recordChannelBotTest({ platform: channel.platform, outcome: 'error', reason });
        logChannelStructured('warn', {
          component: 'channels-service',
          event: 'channel_bot_test_failed',
          platform: channel.platform,
          channel_id: channel.id,
          workspace_id: owner.workspaceId,
          error_code: 'BOT_TEST_EXCEPTION',
          reason,
        });
        throw error;
      }
      const result = enrichChannelTestFailure(channel.platform, rawResult);
      if (result.ok) {
        recordChannelBotTest({ platform: channel.platform, outcome: 'ok', reason: 'none' });
        await store.updateRuntimeState(channel.id, {
          ...(result.botIdentity ? { botIdentity: result.botIdentity } : {}),
          lastError: null,
        }).catch(() => {
          // fail-open: connection probe result is still returned when runtime-state persistence fails.
        });
      } else {
        const reason = classifyChannelBotTestErrorReason(result.errorCode, result.error ?? result.message);
        recordChannelBotTest({ platform: channel.platform, outcome: 'error', reason });
        logChannelStructured('warn', {
          component: 'channels-service',
          event: 'channel_bot_test_failed',
          platform: channel.platform,
          channel_id: channel.id,
          workspace_id: owner.workspaceId,
          error_code: result.errorCode ?? 'BOT_TEST_FAILED',
          reason,
        });
        await store.updateRuntimeState(channel.id, {
          lastError: result.error ?? 'Connection test failed',
        }).catch(() => {
          // fail-open: connection probe result is still returned when runtime-state persistence fails.
        });
      }
      return result;
    },

    async issueOwnerClaim(owner: ChannelOwner, id: string, expected?: Record<string, unknown>) {
      const current = await requireOwned(owner, id);
      if (current.platform !== 'feishu') throw new CloudError('INVALID_ARGUMENT', 'Feishu only.', { status: 400 });
      if (expected && (expected.ownerSenderId !== (current.config.ownerSenderId ?? null)
        || expected.ownerBindingId !== (current.config.ownerBindingId ?? null))) {
        throw new CloudError('REVISION_CONFLICT', 'Owner changed. Refresh and retry.', { status: 409 });
      }
      // Reissuing rotates the secret, never the creator-confirmed recipient.
      let recoverySender = current.config.ownerRecoverySenderId;
      if (expected?.recoveryPairingId !== undefined) {
        const pairingId = expected.recoveryPairingId;
        const row = typeof pairingId === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(pairingId)
          ? await store.findPairingById(id, pairingId) : null;
        const sender = row?.externalSenderId;
        if (hasBoundChannelOwner(current.config) || row?.kind !== 'pairing_request' || row.status !== 'approved'
          || !sender || !/^ou_[A-Za-z0-9_-]+$/.test(sender) || !current.config.allowedSenders.includes(sender)
          || !current.config.collaboratorSenders?.includes(sender)) {
          throw new CloudError('REVISION_CONFLICT', 'This account is not eligible for recovery.', { status: 409 });
        }
        recoverySender = sender;
      }
      const config = { ...current.config, ownerSenderId: null, ownerBindingId: randomUUID(),
        ownerRecoverySenderId: recoverySender,
        allowedSenders: current.config.allowedSenders.filter(sender => !isBoundChannelOwner(current.config, sender)) };
      const pending = store.ensureFeishuOwnerCode ? null : await ensureOwnerClaimCode({ ...current, config });
      if (!store.ensureFeishuOwnerCode && !pending) throw new CloudError('REVISION_CONFLICT', 'Could not issue a new owner code.', { status: 409 });
      const updated = await store.update(owner, id, {
        config, expectedConfig: current.config, invalidateClaims: 'owner', issueOwnerCodeTtlMs: OWNER_CLAIM_TTL_MS,
      });
      if (!updated) throw new CloudError('REVISION_CONFLICT', 'Channel changed.', { status: 409 });
      if (pending) await expireUnboundOwnerClaimCodes(id, pending.code);
      const previous = current.config.ownerSenderId ?? current.config.allowedSenders.find(sender => isBoundChannelOwner(current.config, sender));
      if (previous) await coordinator.publishSync({
        channelId: id, action: 'revoke', workspaceId: owner.workspaceId, principal: previous,
      });
      const code = pending ?? await findActiveOwnerClaimCode(updated);
      await coordinator.publishSync({ channelId: id, action: updated.enabled ? 'reload' : 'stop' });
      if (!code) throw new CloudError('REVISION_CONFLICT', 'Could not issue a new owner code.', { status: 409 });
      return { channel: summarizeChannel(updated, code, updated.workspaceName) };
    },

    async reconnect(owner: ChannelOwner, id: string): Promise<{ ok: true }> {
      const channel = await requireOwned(owner, id);
      await coordinator.publishSync({ channelId: channel.id, action: channel.enabled ? 'reload' : 'stop' });
      return { ok: true };
    },

    async simulateMessage(owner: ChannelOwner, id: string, input: ChannelSimulateInput): Promise<ChannelSimulateResult> {
      const channel = await requireOwned(owner, id);
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (!text) {
        throw new CloudError('INVALID_ARGUMENT', 'Message text is required.', { status: 400 });
      }
      const chatId = input.chatId?.trim() || 'simulator';
      return router.handleInbound(
        channel,
        {
          channelId: channel.id,
          platform: channel.platform,
          eventId: `sim_${randomUUID()}`,
          chatId,
          threadKey: `sim:${chatId}`,
          senderId: input.senderId?.trim() || `owner:${owner.ownerId}`,
          senderName: input.senderName?.trim() || 'Simulator',
          chatType: input.chatType === 'group' ? 'group' : 'dm',
          isMentioned: input.isMentioned ?? true,
          text,
        },
        { dryRun: true },
      );
    },

    async listSessions(owner: ChannelOwner, id: string) {
      await requireOwned(owner, id);
      return { sessions: await store.listSessions(id, 50) };
    },

    async listMessages(owner: ChannelOwner, id: string) {
      await requireOwned(owner, id);
      return { messages: await store.listMessages(id, 50) };
    },

    async listPairings(owner: ChannelOwner, id: string) {
      const channel = await requireOwned(owner, id);
      const candidates = channel.platform === 'feishu' && !hasBoundChannelOwner(channel.config)
        ? channel.config.collaboratorSenders : undefined;
      return { pairings: await store.listPairings(id, 50, candidates) };
    },

    async createCollaboratorInvite(owner: ChannelOwner, id: string, note?: string): Promise<{ pairing: ChannelPairingRecord; joinCommand: string }> {
      const channel = await requireOwned(owner, id);
      const code = generatePairingCode(8);
      const pairing = await store.createPairing({
        channelId: id,
        kind: 'collaborator_invite',
        code,
        externalSenderName: note?.trim() ? note.trim().slice(0, 80) : null,
        role: 'collaborator',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      });
      recordChannelPairing({ platform: channel.platform, outcome: 'requested' });
      return { pairing, joinCommand: `/join ${code}` };
    },

    async decidePairing(
      owner: ChannelOwner,
      id: string,
      pairingId: string,
      approved: boolean,
    ): Promise<{ pairing: ChannelPairingRecord; channel: ChannelSummary }> {
      const channel = await requireOwned(owner, id);
      const pairing = await store.findPairingById(id, pairingId);
      if (!pairing) {
        recordChannelPairing({ platform: channel.platform, outcome: 'failed' });
        throw new CloudError('NOT_FOUND', 'Pairing request not found.', { status: 404 });
      }
      if (pairing.status !== 'pending') {
        recordChannelPairing({ platform: channel.platform, outcome: 'failed' });
        throw new CloudError(
          'REVISION_CONFLICT',
          `Pairing request has already been ${pairing.status}.`,
          {
            status: 409,
            applied: false,
            details: { errorCode: 'PAIRING_ALREADY_DECIDED', pairingId: pairing.id, status: pairing.status },
          },
        );
      }
      const expiresAtMs = Date.parse(pairing.expiresAt);
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        await store.updatePairingStatus(id, pairingId, 'expired').catch(() => {
          // fail-open: still reject the expired pairing even if status persistence fails.
        });
        recordChannelPairing({ platform: channel.platform, outcome: 'expired' });
        logChannelStructured('warn', {
          component: 'channels-service',
          event: 'channel_pairing_expired',
          platform: channel.platform,
          channel_id: id,
          workspace_id: owner.workspaceId,
          error_code: 'PAIRING_EXPIRED',
          reason: 'pairing_expired',
        });
        throw new CloudError(
          'PAIRING_EXPIRED',
          'Pairing request has expired.',
          {
            status: 410,
            applied: false,
            details: { errorCode: 'PAIRING_EXPIRED', pairingId: pairing.id, expiresAt: pairing.expiresAt },
          },
        );
      }
      if (channel.platform === 'feishu' && approved && pairing.role === 'owner' && !pairing.externalSenderId) {
        throw new CloudError('REVISION_CONFLICT', 'Owner binding is unavailable.', { status: 409 });
      }
      const nextStatus = approved ? 'approved' : 'rejected';
      const grant = approved && channel.platform === 'feishu' && pairing.externalSenderId && store.grantFeishuMember;
      const updatedPairing = grant
        ? await grant(channel, pairingId, 'approved', pairing.externalSenderId!)
        : await store.updatePairingStatus(id, pairingId, nextStatus);
      if (!updatedPairing) {
        const latest = await store.findPairingById(id, pairingId).catch(() => {
          // fail-open: fall back to conflict response if post-race re-read fails.
          return null;
        });
        const latestExpiresAtMs = latest ? Date.parse(latest.expiresAt) : Number.NaN;
        if (
          latest
          && latest.status === 'pending'
          && (!Number.isFinite(latestExpiresAtMs) || latestExpiresAtMs <= Date.now())
        ) {
          await store.updatePairingStatus(id, pairingId, 'expired').catch(() => {
            // fail-open: still reject the expired pairing even if status persistence fails.
          });
          recordChannelPairing({ platform: channel.platform, outcome: 'expired' });
          throw new CloudError(
            'PAIRING_EXPIRED',
            'Pairing request has expired.',
            {
              status: 410,
              applied: false,
              details: { errorCode: 'PAIRING_EXPIRED', pairingId: pairing.id, expiresAt: latest.expiresAt },
            },
          );
        }
        const latestStatus = latest?.status ?? 'decided';
        recordChannelPairing({ platform: channel.platform, outcome: 'failed' });
        throw new CloudError(
          'REVISION_CONFLICT',
          `Pairing request has already been ${latestStatus}.`,
          {
            status: 409,
            applied: false,
            details: { errorCode: 'PAIRING_ALREADY_DECIDED', pairingId: pairing.id, status: latestStatus },
          },
        );
      }
      recordChannelPairing({ platform: channel.platform, outcome: approved ? 'confirmed' : 'failed' });
      let updatedChannel = grant ? await requireOwned(owner, id) : channel;
      if (!grant && approved && pairing.externalSenderId) {
        const latestChannel = (await store.getByOwner(owner, id)) ?? channel;
        const currentCollaborators = latestChannel.config.collaboratorSenders ?? [];
        const hasExistingOwner = hasBoundChannelOwner(latestChannel.config);
        const isExistingSenderOwner = isBoundChannelOwner(latestChannel.config, pairing.externalSenderId);
        const promoteToOwner = (channel.platform !== 'feishu' && pairing.role === 'owner')
          || (channel.platform !== 'feishu' && pairing.kind === 'pairing_request' && !hasExistingOwner);
        const nextAllowed = [...new Set([...latestChannel.config.allowedSenders, pairing.externalSenderId])];
        const nextCollaborators = promoteToOwner || isExistingSenderOwner
          ? currentCollaborators.filter((senderId) => senderId !== pairing.externalSenderId)
          : [...new Set([...currentCollaborators, pairing.externalSenderId])];
        const saved = await store.update(owner, id, {
          expectedConfig: latestChannel.config,
          config: {
            ...latestChannel.config,
            allowedSenders: nextAllowed,
            collaboratorSenders: nextCollaborators,
          },
        });
        if (!saved) throw new CloudError('REVISION_CONFLICT', 'Channel changed.', { status: 409 });
        updatedChannel = saved;
        if (promoteToOwner) {
          await expireUnboundOwnerClaimCodes(updatedChannel.id);
        }
      }
      const ownerClaim = await findActiveOwnerClaimCode(updatedChannel);
      const wsName = await resolveWorkspaceLabel(updatedChannel.workspaceId, updatedChannel.workspaceName);
      return {
        pairing: updatedPairing,
        channel: summarizeChannel(updatedChannel, ownerClaim, wsName),
      };
    },
  };
}

export type ChannelService = ReturnType<typeof createChannelService>;
