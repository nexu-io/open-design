import { randomUUID } from 'node:crypto';
import { format } from 'node:url';
import {
  normalizeChannelConfig,
  type ChannelAccessPolicy,
  type ChannelBotIdentity,
  type ChannelOwnerClaimCode,
  type ChannelSummary,
  type FeishuRegistrationBeginInput,
  type FeishuRegistrationBeginResult,
  type FeishuRegistrationDomain,
  type FeishuRegistrationPollResult,
} from '../../shared/channels.ts';
import { CloudError } from '../contracts/errors.ts';
import { feishuAdapter } from './adapters/feishu.ts';
import type { ChannelRedisLike } from './stores/redis-coord.ts';
import {
  CHANNEL_PLATFORM_BY_ID,
  type ChannelCoordinatorPort,
  type ChannelOwner,
  type ChannelStorePort,
  type DecryptedChannel,
} from './types.ts';

/**
 * Hardcoded official Feishu / Lark public app-registration endpoints.
 * Never accept arbitrary registration hosts or client-supplied device codes.
 */
export const FEISHU_REGISTRATION_ENDPOINTS: Readonly<Record<FeishuRegistrationDomain, string>> = {
  feishu: format({ protocol: 'https:', hostname: 'accounts.feishu.cn', pathname: '/oauth/v1/app/registration' }),
  lark: format({ protocol: 'https:', hostname: 'accounts.larksuite.com', pathname: '/oauth/v1/app/registration' }),
};

const ALLOWED_VERIFICATION_HOSTS = new Set<string>([
  'open.feishu.cn',
  'open.larksuite.com',
  'accounts.feishu.cn',
  'accounts.larksuite.com',
]);

const MIN_SESSION_TTL_SEC = 60;
const MAX_SESSION_TTL_SEC = 3600;
const DEFAULT_SESSION_TTL_SEC = 600;
const COMPLETED_RETENTION_MS = 60_000;
// Must exceed UPSTREAM_TIMEOUT_MS + BOT_PROBE_TIMEOUT_MS + persistence headroom.
const POLL_LOCK_TTL_MS = 35_000;
const UPSTREAM_TIMEOUT_MS = 15_000;
const BOT_PROBE_TIMEOUT_MS = 5_000;
const MAX_MEMORY_SESSIONS = 500;

const REDIS_UNLOCK_SCRIPT =
  'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';

export type PendingFeishuRegistrationSession = {
  registrationId: string;
  workspaceId: string;
  ownerId: string;
  domain: FeishuRegistrationDomain;
  deviceCode: string;
  name?: string;
  accessPolicy: ChannelAccessPolicy;
  groupRequireMention: boolean;
  allowWebDeploy: boolean;
  intervalSeconds: number;
  expiresAt: string;
  expiresAtMs: number;
  completedChannelId?: string;
  autoBoundOwner?: boolean;
};

export type FeishuRegistrationStorePort = {
  save: (session: PendingFeishuRegistrationSession, ttlMs: number) => Promise<void>;
  get: (registrationId: string) => Promise<PendingFeishuRegistrationSession | null>;
  delete: (registrationId: string) => Promise<void>;
  acquireLock: (registrationId: string, ttlMs?: number) => Promise<string | null>;
  releaseLock: (registrationId: string, token: string) => Promise<void>;
};

export function createMemoryFeishuRegistrationStore(): FeishuRegistrationStorePort {
  const sessions = new Map<string, { data: PendingFeishuRegistrationSession; expireAt: number }>();
  const locks = new Map<string, { token: string; expireAt: number }>();

  const prune = (now: number) => {
    for (const [id, entry] of sessions.entries()) {
      if (entry.expireAt <= now) sessions.delete(id);
    }
    while (sessions.size >= MAX_MEMORY_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (!oldest) break;
      sessions.delete(oldest);
    }
    for (const [id, entry] of locks.entries()) {
      if (entry.expireAt <= now) locks.delete(id);
    }
  };

  return {
    async save(session, ttlMs) {
      const now = Date.now();
      prune(now);
      sessions.set(session.registrationId, {
        data: { ...session },
        expireAt: now + Math.max(1_000, ttlMs),
      });
    },

    async get(registrationId) {
      const entry = sessions.get(registrationId);
      if (!entry) return null;
      if (entry.expireAt <= Date.now()) {
        sessions.delete(registrationId);
        return null;
      }
      return { ...entry.data };
    },

    async delete(registrationId) {
      sessions.delete(registrationId);
    },

    async acquireLock(registrationId, ttlMs = POLL_LOCK_TTL_MS) {
      const now = Date.now();
      const existing = locks.get(registrationId);
      if (existing && existing.expireAt > now) return null;
      const token = randomUUID();
      locks.set(registrationId, { token, expireAt: now + Math.max(1_000, ttlMs) });
      return token;
    },

    async releaseLock(registrationId, token) {
      const existing = locks.get(registrationId);
      if (existing && existing.token === token) {
        locks.delete(registrationId);
      }
    },
  };
}

export function createRedisFeishuRegistrationStore(redis: ChannelRedisLike): FeishuRegistrationStorePort {
  const sessionKey = (id: string) => `og:channel:feishu-reg:${id}`;
  const lockKey = (id: string) => `og:channel:feishu-reg-lock:${id}`;

  return {
    async save(session, ttlMs) {
      await redis.set(sessionKey(session.registrationId), JSON.stringify(session), 'PX', Math.max(1_000, Math.floor(ttlMs)));
    },

    async get(registrationId) {
      const raw = await redis.get(sessionKey(registrationId));
      if (!raw) return null;
      try {
        return JSON.parse(raw) as PendingFeishuRegistrationSession;
      } catch {
        // fail-open: corrupted Redis session payload treated as expired/missing.
        return null;
      }
    },

    async delete(registrationId) {
      await redis.del(sessionKey(registrationId)).catch(() => {
        // fail-open: session key expires automatically via Redis TTL.
      });
    },

    async acquireLock(registrationId, ttlMs = POLL_LOCK_TTL_MS) {
      const token = randomUUID();
      const res = await redis.set(lockKey(registrationId), token, 'PX', Math.max(1_000, Math.floor(ttlMs)), 'NX');
      return res === 'OK' ? token : null;
    },

    async releaseLock(registrationId, token) {
      await redis.eval(REDIS_UNLOCK_SCRIPT, 1, lockKey(registrationId), token).catch(() => {
        // fail-open: lock expires automatically via Redis TTL.
      });
    },
  };
}

function normalizeDomain(raw: unknown): FeishuRegistrationDomain {
  return raw === 'lark' ? 'lark' : 'feishu';
}

function resolveTenantBrandDomain(
  tenantBrand: unknown,
  fallback: FeishuRegistrationDomain,
): FeishuRegistrationDomain {
  if (typeof tenantBrand !== 'string') return fallback;
  const cleaned = tenantBrand.trim().toLowerCase();
  if (cleaned === 'lark' || cleaned === 'larksuite') return 'lark';
  if (cleaned === 'feishu') return 'feishu';
  return fallback;
}

function validateVerificationUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_VERIFICATION_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    // fail-open: malformed verification URL is treated as absent and rejected by the caller.
    return null;
  }
}

async function postRegistrationForm(
  domain: FeishuRegistrationDomain,
  params: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const endpoint = FEISHU_REGISTRATION_ENDPOINTS[domain];
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Feishu registration request failed.';
    throw new CloudError('SERVICE_UNAVAILABLE', `Could not reach Feishu registration service: ${msg}`, { status: 502 });
  }
  const data = (await response.json().catch(() => {
    // fail-open: non-JSON response handled via HTTP status below.
    return {};
  })) as Record<string, unknown>;
  return { status: response.status, data };
}

export type FeishuRegistrationServiceDeps = {
  registrationStore: FeishuRegistrationStorePort;
  channelStore: ChannelStorePort;
  coordinator: ChannelCoordinatorPort;
  fetchImpl: typeof fetch;
  summarizeChannel: (
    channel: DecryptedChannel,
    ownerClaimCode?: ChannelOwnerClaimCode | null,
    workspaceNameOverride?: string | null,
  ) => ChannelSummary;
  resolveWorkspaceLabel?: (workspaceId: string, existing?: string | null) => Promise<string | null>;
  assertBotAvailable?: (
    owner: ChannelOwner,
    platform: DecryptedChannel['platform'],
    credentials: DecryptedChannel['credentials'],
    botIdentity?: DecryptedChannel['botIdentity'],
  ) => Promise<string | null>;
  handleUniqueBotRaceError?: (
    error: unknown,
    owner: ChannelOwner,
    platform: DecryptedChannel['platform'],
    credentials: DecryptedChannel['credentials'],
    botIdentity?: DecryptedChannel['botIdentity'],
  ) => Promise<never>;
  findActiveOwnerClaimCode: (channel: DecryptedChannel) => Promise<ChannelOwnerClaimCode | null>;
  ensureOwnerClaimCode: (channel: DecryptedChannel) => Promise<ChannelOwnerClaimCode | null>;
};

export async function beginFeishuAppRegistration(
  deps: FeishuRegistrationServiceDeps,
  owner: ChannelOwner,
  input: FeishuRegistrationBeginInput = {},
): Promise<FeishuRegistrationBeginResult> {
  const domain = normalizeDomain(input.domain);
  const { status, data } = await postRegistrationForm(
    domain,
    {
      action: 'begin',
      archetype: 'PersonalAgent',
      auth_method: 'client_secret',
      request_user_info: 'open_id',
    },
    deps.fetchImpl,
  );

  const deviceCode = typeof data.device_code === 'string' ? data.device_code.trim() : '';
  const verificationUrl = validateVerificationUrl(data.verification_uri_complete ?? data.verification_uri);
  const userCode = typeof data.user_code === 'string' && data.user_code.trim() ? data.user_code.trim() : undefined;

  if (status < 200 || status >= 300 || !deviceCode || !verificationUrl) {
    const upstreamErr = typeof data.error_description === 'string' && data.error_description.trim()
      ? data.error_description.trim()
      : typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Feishu registration begin failed (${status})`;
    throw new CloudError('SERVICE_UNAVAILABLE', upstreamErr, { status: 502 });
  }

  const rawExpires = Number(data.expires_in ?? data.expire_in ?? DEFAULT_SESSION_TTL_SEC);
  const expiresSec = Number.isFinite(rawExpires)
    ? Math.min(MAX_SESSION_TTL_SEC, Math.max(MIN_SESSION_TTL_SEC, Math.floor(rawExpires)))
    : DEFAULT_SESSION_TTL_SEC;
  const rawInterval = Number(data.interval ?? 5);
  const intervalSeconds = Number.isFinite(rawInterval)
    ? Math.min(30, Math.max(2, Math.floor(rawInterval)))
    : 5;

  const registrationId = randomUUID();
  const expiresAtMs = Date.now() + expiresSec * 1000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const normalizedConfig = normalizeChannelConfig('feishu', {
    domain,
    accessPolicy: input.accessPolicy ?? 'open',
    groupRequireMention: input.groupRequireMention ?? true,
    allowWebDeploy: input.allowWebDeploy ?? true,
  });

  const session: PendingFeishuRegistrationSession = {
    registrationId,
    workspaceId: owner.workspaceId,
    ownerId: owner.ownerId,
    domain,
    deviceCode,
    ...(typeof input.name === 'string' && input.name.trim() ? { name: input.name.trim().slice(0, 80) } : {}),
    accessPolicy: normalizedConfig.accessPolicy,
    groupRequireMention: normalizedConfig.groupRequireMention,
    allowWebDeploy: normalizedConfig.allowWebDeploy,
    intervalSeconds,
    expiresAt,
    expiresAtMs,
  };

  await deps.registrationStore.save(session, expiresSec * 1000);

  return {
    registrationId,
    domain,
    verificationUrl,
    ...(userCode ? { userCode } : {}),
    intervalSeconds,
    expiresAt,
  };
}

export async function pollFeishuAppRegistration(
  deps: FeishuRegistrationServiceDeps,
  owner: ChannelOwner,
  registrationId: string,
): Promise<FeishuRegistrationPollResult> {
  const initialSession = await deps.registrationStore.get(registrationId);
  if (
    !initialSession
    || initialSession.workspaceId !== owner.workspaceId
    || initialSession.ownerId !== owner.ownerId
  ) {
    throw new CloudError('NOT_FOUND', 'Registration session not found or expired.', { status: 404 });
  }

  if (initialSession.completedChannelId) {
    const existing = await deps.channelStore.getByOwner(owner, initialSession.completedChannelId);
    if (existing) {
      const ownerClaimCode = initialSession.autoBoundOwner ? null : await deps.findActiveOwnerClaimCode(existing);
      return {
        status: 'completed',
        channel: deps.summarizeChannel(existing, ownerClaimCode),
        autoBoundOwner: Boolean(initialSession.autoBoundOwner),
      };
    }
    await deps.registrationStore.delete(registrationId);
    return { status: 'expired' };
  }

  if (Date.now() >= initialSession.expiresAtMs) {
    await deps.registrationStore.delete(registrationId);
    return { status: 'expired' };
  }

  const lockToken = await deps.registrationStore.acquireLock(registrationId, POLL_LOCK_TTL_MS);
  if (!lockToken) {
    // Another concurrent poll for this registrationId is already in flight.
    return {
      status: 'pending',
      intervalSeconds: initialSession.intervalSeconds,
      expiresAt: initialSession.expiresAt,
    };
  }

  try {
    // Re-read inside lock to guarantee idempotency across concurrent polls.
    const session = await deps.registrationStore.get(registrationId);
    if (
      !session
      || session.workspaceId !== owner.workspaceId
      || session.ownerId !== owner.ownerId
    ) {
      throw new CloudError('NOT_FOUND', 'Registration session not found or expired.', { status: 404 });
    }
    if (session.completedChannelId) {
      const existing = await deps.channelStore.getByOwner(owner, session.completedChannelId);
      if (existing) {
        const ownerClaimCode = session.autoBoundOwner ? null : await deps.findActiveOwnerClaimCode(existing);
        return {
          status: 'completed',
          channel: deps.summarizeChannel(existing, ownerClaimCode),
          autoBoundOwner: Boolean(session.autoBoundOwner),
        };
      }
      await deps.registrationStore.delete(registrationId);
      return { status: 'expired' };
    }
    if (Date.now() >= session.expiresAtMs || !session.deviceCode) {
      await deps.registrationStore.delete(registrationId);
      return { status: 'expired' };
    }

    const { status, data } = await postRegistrationForm(
      session.domain,
      {
        action: 'poll',
        device_code: session.deviceCode,
      },
      deps.fetchImpl,
    );

    const errorCode = typeof data.error === 'string' ? data.error.trim().toLowerCase() : '';
    const errorDescription = typeof data.error_description === 'string' ? data.error_description.trim() : '';

    if (errorCode === 'authorization_pending') {
      return {
        status: 'pending',
        intervalSeconds: session.intervalSeconds,
        expiresAt: session.expiresAt,
      };
    }

    if (errorCode === 'slow_down') {
      const nextInterval = Math.min(30, session.intervalSeconds + 5);
      const remainingMs = Math.max(1_000, session.expiresAtMs - Date.now());
      await deps.registrationStore.save({ ...session, intervalSeconds: nextInterval }, remainingMs);
      return {
        status: 'pending',
        intervalSeconds: nextInterval,
        expiresAt: session.expiresAt,
      };
    }

    if (errorCode === 'expired_token' || errorCode === 'invalid_grant') {
      await deps.registrationStore.delete(registrationId);
      return { status: 'expired' };
    }

    if (errorCode === 'access_denied') {
      await deps.registrationStore.delete(registrationId);
      return {
        status: 'denied',
        error: errorDescription || 'Authorization was declined.',
      };
    }

    const clientId = typeof data.client_id === 'string' ? data.client_id.trim() : '';
    const clientSecret = typeof data.client_secret === 'string' ? data.client_secret.trim() : '';
    if (status < 200 || status >= 300 || !clientId || !clientSecret) {
      throw new CloudError(
        'SERVICE_UNAVAILABLE',
        errorDescription || errorCode || `Feishu registration poll failed (${status})`,
        { status: 502 },
      );
    }

    const userInfo = (data.user_info && typeof data.user_info === 'object' && !Array.isArray(data.user_info))
      ? (data.user_info as Record<string, unknown>)
      : null;
    const rawOpenId = typeof userInfo?.open_id === 'string'
      ? userInfo.open_id
      : typeof data.open_id === 'string'
        ? data.open_id
        : '';
    const openId = /^ou_[A-Za-z0-9_-]+$/.test(rawOpenId.trim()) ? rawOpenId.trim() : '';
    const resolvedDomain = resolveTenantBrandDomain(userInfo?.tenant_brand ?? data.tenant_brand, session.domain);

    const allowedSenders = openId ? [openId] : [];
    const config = normalizeChannelConfig('feishu', {
      domain: resolvedDomain,
      accessPolicy: session.accessPolicy,
      ownerSenderId: openId || null,
      paidGenerationPolicy: 'auto',
      allowedSenders,
      groupRequireMention: session.groupRequireMention,
      allowWebDeploy: session.allowWebDeploy,
    });

    const channelId = randomUUID();
    const spec = CHANNEL_PLATFORM_BY_ID.feishu;
    let botIdentity: ChannelBotIdentity | null = null;
    try {
      const probeDraft: DecryptedChannel = {
        id: channelId,
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        platform: 'feishu',
        name: session.name || spec.name,
        enabled: true,
        transport: 'feishu_ws',
        config,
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
        credentials: { appId: clientId, appSecret: clientSecret },
      };
      let probeTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        const probe = await Promise.race([
          feishuAdapter.testConnection(probeDraft, deps.fetchImpl),
          new Promise<null>((resolve) => {
            probeTimer = setTimeout(() => resolve(null), BOT_PROBE_TIMEOUT_MS);
            if (typeof (probeTimer as unknown as { unref?: () => void }).unref === 'function') {
              (probeTimer as unknown as { unref: () => void }).unref();
            }
          }),
        ]);
        if (probe && probe.ok && probe.botIdentity) {
          botIdentity = probe.botIdentity;
        }
      } finally {
        if (probeTimer) clearTimeout(probeTimer);
      }
    } catch {
      // fail-open: bot identity probe is optional and populated by the gateway on connect.
    }

    const feishuCredentials = { appId: clientId, appSecret: clientSecret };
    let botUniqueKey: string | null = null;
    try {
      botUniqueKey = deps.assertBotAvailable
        ? await deps.assertBotAvailable(owner, 'feishu', feishuCredentials, botIdentity)
        : `app:${clientId}`;
    } catch (error) {
      await deps.registrationStore.delete(registrationId);
      throw error;
    }

    const channelName = (session.name || botIdentity?.botName || spec.name).slice(0, 80);
    let created: DecryptedChannel;
    try {
      created = await deps.channelStore.create({
        id: channelId,
        workspaceId: owner.workspaceId,
        ownerId: owner.ownerId,
        platform: 'feishu',
        name: channelName,
        enabled: true,
        transport: 'feishu_ws',
        config,
        credentials: feishuCredentials,
        webhookSecretHash: null,
        botIdentity,
        botUniqueKey,
      });
    } catch (error) {
      await deps.registrationStore.delete(registrationId);
      if (deps.handleUniqueBotRaceError) {
        await deps.handleUniqueBotRaceError(error, owner, 'feishu', feishuCredentials, botIdentity);
      }
      throw error;
    }

    const ownerClaimCode = openId ? null : await deps.ensureOwnerClaimCode(created);
    const wsName = deps.resolveWorkspaceLabel
      ? await deps.resolveWorkspaceLabel(created.workspaceId, created.workspaceName)
      : (created.workspaceName ?? null);

    // Scrub deviceCode and retain completedChannelId briefly for idempotent poll retries.
    await deps.registrationStore.save(
      {
        ...session,
        deviceCode: '',
        completedChannelId: created.id,
        autoBoundOwner: Boolean(openId),
      },
      COMPLETED_RETENTION_MS,
    );

    await deps.coordinator.publishSync({ channelId: created.id, action: 'reload' });

    return {
      status: 'completed',
      channel: deps.summarizeChannel(created, ownerClaimCode, wsName),
      autoBoundOwner: Boolean(openId),
    };
  } finally {
    await deps.registrationStore.releaseLock(registrationId, lockToken);
  }
}
