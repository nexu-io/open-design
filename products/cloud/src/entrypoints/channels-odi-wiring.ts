import { createUsageReader } from '../channels/feishu-usage.ts';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import type { Redis } from 'ioredis';
import type { CloudTrackingBridgeActor } from '../../shared/cloud-tracking-bridge.ts';
import type { CloudTrackingHandle, V2ServerActorContext } from '../cloud-tracking.ts';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import type { AmrPilotSession } from '../auth/amr-pilot-auth.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import { intersectScopesWithRole, type AuthKeyValueCache, type AuthStore } from '../auth/store.ts';
import {
  createCloudChannelAdapters,
  type CloudChannelBridgePort,
  type CloudPublicationPort,
  type CloudPublishApprovalPort,
} from '../channels/cloud-adapters.ts';
import {
  createCloudAmrBrainPort,
  createOwnerAmrIdentityResolver,
  createOwnerPilotSession,
  createPgChannelActorAuthorizer,
} from '../channels/cloud-runtime-helpers.ts';
import { createTurnJobConsumerHandler } from '../channels/cloud-turn-job-bridge.ts';
import { ChannelCredentialCipher, type ChannelCipherConfig } from '../channels/crypto.ts';
import { createRedisFeishuRegistrationStore } from '../channels/feishu-registration.ts';
import { completeFeishuPublication } from '../channels/feishu-publish-request.ts';
import { feishuAdapter } from '../channels/adapters/feishu.ts';
import { createChannelRouter, type ChannelRouterDeps } from '../channels/router.ts';
import { createChannelRoutes } from '../channels/routes.ts';
import { createChannelService, type ChannelService } from '../channels/service.ts';
import { createPgChannelStore } from '../channels/stores/pg-store.ts';
import {
  createLocalChannelCoordinator,
  createRedisChannelCoordinator,
  type ChannelEventBusLike,
  type ChannelRedisLike,
} from '../channels/stores/redis-coord.ts';
import {
  createInMemoryCloudTurnJobPort,
  createRedisCloudTurnJobPort,
  type CloudTurnJobPort,
  type TurnJobConsumerHandle,
} from '../channels/turn-job-port.ts';
import type {
  ChannelCoordinatorPort,
  ChannelOwner,
  ChannelStorePort,
  ChannelSuperAgentRunner,
} from '../channels/types.ts';
import { hasMinRole, hasScope, type AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { Database } from '../db/client.ts';
import { configuredMergedSiteBase, type MergedSiteConfig } from '../infra/merged-site.ts';
import type { RateLimiter } from '../infra/redis.ts';
import { createPgPersonalAgentStore } from '../personal-agent/pg-store.ts';
import { createPersonalAgentRoutes } from '../personal-agent/routes.ts';
import { createPersonalAgentRuntime, type PersonalAgentRuntime } from '../personal-agent/runtime.ts';
import { getPatPilotCaller } from '../personal-agent/security.ts';
import type { PersonalAgentBrainPort, PersonalAgentStorePort } from '../personal-agent/types.ts';
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { amrPilotSession } from '../auth/cloud-pilot-session.ts';
import { amrPilotPatSessionKey, PAT_PILOT_SESSION_PREFIX } from '../auth/session.ts';
import { parseChannelPilotSessionKey } from '../channels/cloud-runtime-helpers.ts';

export type { CloudChannelBridgePort };

export function resolveCloudBridgePilotSession(
  sessionKey: string,
  owner: CloudDataOwner | undefined,
  deps: {
    authCache: Pick<AuthKeyValueCache, 'get'> & Partial<Pick<AuthKeyValueCache, 'set'>>;
    authStore: AuthStore;
    amrPilotPatSession: (tokenId: string) => AmrPilotSession;
    authMode: AuthContext['authMode'];
    amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  },
): AmrPilotSession {
  if (sessionKey.startsWith(PAT_PILOT_SESSION_PREFIX)) {
    return deps.amrPilotPatSession(sessionKey.slice(PAT_PILOT_SESSION_PREFIX.length));
  }
  const channelOwner = parseChannelPilotSessionKey(sessionKey);
  if (channelOwner) {
    return createOwnerPilotSession(channelOwner, createOwnerAmrIdentityResolver({
      authStore: deps.authStore,
      authMode: deps.authMode,
      amrIdentity: deps.amrIdentity,
    }));
  }
  return amrPilotSession(sessionKey, deps.authCache, deps.authStore, owner ? { workspaceId: owner.workspaceId } : undefined);
}

export interface ChannelsOdiApiDeps {
  /** Optional Redis client used by the cloud Channels coordinator and durable turn-job port. */
  readonly channelRedis?: Redis;
  readonly channelStore?: ChannelStorePort;
  readonly channelCoordinator?: ChannelCoordinatorPort;
  readonly channelTurnJobPort?: CloudTurnJobPort;
  readonly channelRunner?: ChannelSuperAgentRunner;
  readonly channelTurnJobPollMs?: number;
  readonly channelFetch?: typeof fetch;
  readonly personalAgentStore?: PersonalAgentStorePort;
  readonly personalAgentBrain?: PersonalAgentBrainPort;
  readonly resolveChannelSession?: (owner: { workspaceId: string; ownerId: string }, channelId: string) => AmrPilotSession | undefined;
  readonly resolvePatPilotSession?: (tokenId: string) => AmrPilotSession;
}

export interface ChannelsOdiApiServices {
  readonly channelService: ChannelService;
  readonly channelCoordinator: ChannelCoordinatorPort;
  readonly channelTurnJobPort: CloudTurnJobPort;
  readonly personalAgentRuntime: PersonalAgentRuntime;
  readonly closeChannelsOdi: () => Promise<void>;
}

export type ChannelsReadinessStatus = {
  status: 'ready' | 'degraded';
  encryption: 'ready' | 'unconfigured';
  coordinator: 'redis' | 'local';
  gateway: 'worker_managed';
};

export type CreateChannelsAndOdiWiringInput = {
  deps: ChannelsOdiApiDeps;
  config: ChannelCipherConfig & Partial<MergedSiteConfig> & {
    AUTH_MODE: AuthContext['authMode'];
    PAT_AUTH_ENABLED?: boolean;
    AMR_API_INTERNAL_URL?: string;
    OPENDESIGN_API_URL?: string;
    OPENDESIGN_INTERNAL_API_TOKEN?: string;
    OPENDESIGN_S2S_API_KEY?: string;
    OPENDESIGN_LINK_URL?: string;
    PILOT_URLS?: string;
    PREVIEW_PUBLIC_ORIGIN?: string | null;
  };
  internalServiceToken?: string;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupIdentity'>;
  db: Database;
  eventBus: unknown;
  defaultFetch: typeof fetch;
  cloudBridgeEnabled: boolean;
  loadBridge: () => Promise<CloudChannelBridgePort>;
  authStore: Pick<AuthStore, 'findMembership'> & Partial<Pick<AuthStore, 'findActivePatById' | 'findWorkspaceById'>>;
  assets: Pick<AssetLibraryService, 'openAssetVersionFile'>
    & Partial<Pick<AssetLibraryService, 'getAssetVersionMetadata' | 'openAssetThumbnail'>>;
  publishApprovals: CloudPublishApprovalPort;
  appOrigin: string;
  publication?: CloudPublicationPort;
  designPublication?: CloudPublicationPort;
  motionPublication?: CloudPublicationPort;
  isShuttingDown?: () => boolean;
  cloudTracking?: Pick<CloudTrackingHandle, 'trackTurnFinished'>;
  resolveTrackingActor?: (owner: ChannelOwner) => Promise<CloudTrackingBridgeActor | null | undefined>;
  isSynthetic?: (c: Context<AuthEnv>) => boolean;
  logger: {
    info: (msg: string, meta?: Record<string, unknown>) => void;
    warn: (msg: string, meta?: Record<string, unknown>) => void;
    error: (msg: string, meta?: Record<string, unknown>) => void;
  };
};

export function createChannelsAndOdiWiring(input: CreateChannelsAndOdiWiringInput): {
  completeReview: (id: string, record: import('../../shared/publish-approval.ts').PublishApproval) => ReturnType<typeof completeFeishuPublication>;
  services: ChannelsOdiApiServices;
  getReadiness: (redisHealthy: boolean) => ChannelsReadinessStatus;
  mountRoutes: (
    app: Hono<AuthEnv>,
    authWithWelcome: MiddlewareHandler<AuthEnv>,
    rateLimiter?: RateLimiter,
  ) => void;
  close: () => Promise<void>;
} {
  const { deps, config, db, logger } = input;
  const channelFetch = deps.channelFetch ?? input.defaultFetch;
  const channelCipher = new ChannelCredentialCipher(config);
  const channelStore = deps.channelStore ?? createPgChannelStore(db, channelCipher);
  const channelEventBus = (
    typeof (input.eventBus as Partial<ChannelEventBusLike> | undefined)?.publish === 'function'
    && typeof (input.eventBus as Partial<ChannelEventBusLike> | undefined)?.subscribe === 'function'
  )
    ? (input.eventBus as ChannelEventBusLike)
    : undefined;
  const channelCoordinatorMode: 'redis' | 'local' = deps.channelCoordinator
    ? (deps.channelRedis ? 'redis' : 'local')
    : (deps.channelRedis && channelEventBus ? 'redis' : 'local');
  const channelCoordinator = deps.channelCoordinator ?? (
    deps.channelRedis && channelEventBus
      ? createRedisChannelCoordinator(deps.channelRedis as unknown as ChannelRedisLike, channelEventBus)
      : createLocalChannelCoordinator()
  );
  const channelTurnJobPort = deps.channelTurnJobPort ?? (
    deps.channelRedis
      ? createRedisCloudTurnJobPort(deps.channelRedis)
      : createInMemoryCloudTurnJobPort()
  );

  const ownerIdentityResolver = input.amrIdentity
    ? createOwnerAmrIdentityResolver({
        authStore: input.authStore,
        authMode: config.AUTH_MODE,
        amrIdentity: input.amrIdentity,
      })
    : undefined;

  const createPatBoundPilotSession = (
    owner: { workspaceId: string; ownerId: string },
    tokenId: string,
  ): AmrPilotSession => {
    if (deps.resolvePatPilotSession) {
      return deps.resolvePatPilotSession(tokenId);
    }
    return {
      key: amrPilotPatSessionKey(tokenId),
      async readIdentity() {
        if (!config.PAT_AUTH_ENABLED) return null;
        if (!input.authStore.findActivePatById) return null;
        const pat = await input.authStore.findActivePatById(tokenId);
        if (!pat || pat.workspaceId !== owner.workspaceId || pat.userId !== owner.ownerId) {
          return null;
        }
        const membership = await input.authStore.findMembership(pat.workspaceId, pat.userId);
        if (!membership || !hasMinRole(membership, 'editor')) return null;
        const effectiveScopes = intersectScopesWithRole(pat.scopes, membership.role);
        const scopeCtx = { scopes: effectiveScopes };
        if (!hasScope(scopeCtx, 'projects:write') || !hasScope(scopeCtx, 'mcp:tools')) {
          return null;
        }
        if (!ownerIdentityResolver) return 'unknown';
        const identity = await ownerIdentityResolver({
          workspaceId: pat.workspaceId,
          ownerId: pat.userId,
        });
        if (!identity || identity.effectiveWriteAccess !== 'writable') {
          return null;
        }
        return {
          actor: identity.appUserId,
          workspace: identity.externalWorkspaceId,
        };
      },
    };
  };

  const resolveV2Actor = async (owner: ChannelOwner): Promise<V2ServerActorContext | null> => {
    if (!input.resolveTrackingActor) return null;
    const bridgeActor = await input.resolveTrackingActor(owner).catch(() => {
      // fail-open: tracking actor enrichment falls back to owner fields on lookup error.
      return null;
    });
    if (!bridgeActor) return null;
    return {
      accountId: bridgeActor.accountId,
      workspaceId: bridgeActor.externalWorkspaceId,
      workspaceType: bridgeActor.workspaceType,
      email: bridgeActor.email ?? null,
      ...(bridgeActor.isSynthetic ? { isSynthetic: true } : {}),
    };
  };

  const cloudChannelAdapters = createCloudChannelAdapters({
    cloudBridgeEnabled: input.cloudBridgeEnabled,
    loadBridge: input.loadBridge,
    resolveChannelSession: (owner, channelId) => {
      const patCaller = getPatPilotCaller(owner);
      if (patCaller) {
        if (!config.PAT_AUTH_ENABLED) {
          throw new CloudError('FORBIDDEN', 'PAT access to Personal Agent Pilot execution is disabled.', { status: 403 });
        }
        return createPatBoundPilotSession(owner, patCaller.tokenId);
      }
      if (deps.resolveChannelSession) {
        return deps.resolveChannelSession(owner, channelId);
      }
      return ownerIdentityResolver
        ? createOwnerPilotSession(owner, ownerIdentityResolver)
        : undefined;
    },
    resolveTrackingActor: async (owner) => (await input.resolveTrackingActor?.(owner)) ?? undefined,
    authStore: input.authStore,
    authMode: config.AUTH_MODE,
    assets: input.assets,
    publishApprovals: input.publishApprovals,
    appOrigin: input.appOrigin,
    publication: input.publication,
    designPublication: input.designPublication,
    motionPublication: input.motionPublication,
  });

  const effectiveRunner = deps.channelRunner ?? cloudChannelAdapters.channelRunner;
  const authorizeActor = createPgChannelActorAuthorizer({
    authStore: input.authStore,
    authMode: config.AUTH_MODE,
    amrIdentity: input.amrIdentity,
  });

  const personalAgentStore = deps.personalAgentStore ?? createPgPersonalAgentStore(db);
  // AMR billing preflight (`/api/internal/billing/summary/:appUserId`) and OpenDesign Link
  // require AMR's internal token (`OPENDESIGN_INTERNAL_API_TOKEN` / `OPENDESIGN_S2S_API_KEY`),
  // not OpenGame's `OPENGAME_INTERNAL_API_TOKEN` (matching `amrIdentityFromConfig` and `worker-channels`).
  const amrInternalToken = config.OPENDESIGN_INTERNAL_API_TOKEN?.trim()
    || config.OPENDESIGN_S2S_API_KEY?.trim()
    || input.internalServiceToken?.trim()
    || undefined;
  const personalAgentBrain: PersonalAgentBrainPort | undefined = deps.personalAgentBrain ?? createCloudAmrBrainPort({
    amrApiInternalUrl: config.AMR_API_INTERNAL_URL ?? config.OPENDESIGN_API_URL,
    linkUrl: config.OPENDESIGN_LINK_URL,
    pilotUrls: config.PILOT_URLS,
    internalToken: amrInternalToken,
    resolveOwnerIdentity: ownerIdentityResolver,
    fetchImpl: channelFetch,
    onPreflightBlocked: (ev) => {
      logger.warn('Odi AMR billing preflight blocked', {
        workspaceId: ev.workspaceId,
        ownerId: ev.ownerId,
        requestId: ev.requestId,
        status: ev.status,
        code: ev.code,
        errorCode: ev.errorCode,
        reason: ev.reason,
      });
    },
  });

  const personalAgentRuntime = createPersonalAgentRuntime({
    store: personalAgentStore,
    sessions: cloudChannelAdapters.personalAgentSessions,
    deploy: cloudChannelAdapters.channelDeploy,
    publicOrigin: input.appOrigin,
    brain: personalAgentBrain,
    cloudMode: true,
    schedulerSupported: false,
    ...(input.cloudTracking ? { cloudTracking: input.cloudTracking } : {}),
    ...(input.resolveTrackingActor ? { resolveTrackingActor: resolveV2Actor } : {}),
  });

  const mergedSiteBase = config.APP_MERGED_SITE_ORIGIN
    ? configuredMergedSiteBase({
        APP_PUBLIC_ORIGIN: input.appOrigin,
        TRUST_PROXY_HOPS: config.TRUST_PROXY_HOPS ?? 1,
        APP_MERGED_SITE_ORIGIN: config.APP_MERGED_SITE_ORIGIN,
        APP_MERGED_SITE_PASSTHROUGH: config.APP_MERGED_SITE_PASSTHROUGH,
        APP_MERGED_SITE_GATEWAY_HOST: config.APP_MERGED_SITE_GATEWAY_HOST,
        APP_MERGED_SITE_PAGE_PREFIX: config.APP_MERGED_SITE_PAGE_PREFIX ?? '/studio',
        APP_MERGED_SITE_API_PREFIX: config.APP_MERGED_SITE_API_PREFIX ?? '/studio/_api/site',
        APP_MERGED_SITE_AUTH_PREFIX: config.APP_MERGED_SITE_AUTH_PREFIX ?? '/studio/_api/game',
        APP_MERGED_SITE_ASSET_PREFIX: config.APP_MERGED_SITE_ASSET_PREFIX ?? '/studio-assets/game',
        APP_MERGED_SITE_SESSION_PATH: config.APP_MERGED_SITE_SESSION_PATH ?? '/studio',
        APP_COMMIT: config.APP_COMMIT,
      })
    : null;

  const routerDeps: ChannelRouterDeps = {
    readUsage: createUsageReader({
      apiUrl: config.AMR_API_INTERNAL_URL ?? config.OPENDESIGN_API_URL,
      internalToken: amrInternalToken, resolveIdentity: ownerIdentityResolver, fetchImpl: channelFetch,
    }),
    store: channelStore,
    coordinator: channelCoordinator,
    runner: effectiveRunner,
    deploy: cloudChannelAdapters.channelDeploy,
    personalAgent: personalAgentRuntime.channelPort,
    authorizeActor,
    publicOrigin: input.appOrigin,
    previewOrigin: config.PREVIEW_PUBLIC_ORIGIN ?? undefined,
    mergedSiteBase,
    fetchImpl: channelFetch,
    ...(input.cloudTracking ? { cloudTracking: input.cloudTracking } : {}),
    ...(input.resolveTrackingActor ? { resolveTrackingActor: resolveV2Actor } : {}),
    logger: {
      info: (msg, meta) => logger.info(msg, meta),
      warn: (msg, meta) => logger.warn(msg, meta),
      error: (msg, meta) => logger.error(msg, meta),
    },
  };

  const channelRouter = createChannelRouter(routerDeps);

  // Consume durable turn jobs dispatched by standalone `worker-channels` replicas.
  let closing = false;
  let turnJobConsumer: TurnJobConsumerHandle | null = null;
  if (channelTurnJobPort.startConsumer && (deps.channelRedis || deps.channelTurnJobPort)) {
    const handler = createTurnJobConsumerHandler({
      turnJobs: channelTurnJobPort,
      routerDeps,
      runner: effectiveRunner,
      deploy: cloudChannelAdapters.channelDeploy,
      sessions: cloudChannelAdapters.personalAgentSessions,
      authorizeActor,
      isClosing: () => closing || Boolean(input.isShuttingDown?.()),
      ...(input.cloudTracking ? { cloudTracking: input.cloudTracking } : {}),
      ...(input.resolveTrackingActor ? { resolveTrackingActor: resolveV2Actor } : {}),
      logger: {
        warn: (msg, meta) => logger.warn(msg, meta),
        error: (msg, meta) => logger.error(msg, meta),
      },
    });
    turnJobConsumer = channelTurnJobPort.startConsumer(handler, {
      pollIntervalMs: deps.channelTurnJobPollMs ?? 150,
      concurrency: 12,
      onError: (err, job) => {
        logger.warn('Channel turn-job consumer error', {
          jobId: job?.id,
          error: err instanceof Error ? err.message : String(err),
        });
      },
    });
  }

  const close = async (): Promise<void> => {
    closing = true;
    if (turnJobConsumer) {
      const active = turnJobConsumer;
      turnJobConsumer = null;
      await active.stop();
    }
  };

  // Persistent WS gateways run exclusively in standalone `worker-channels` replicas.
  const feishuRegistrationStore = deps.channelRedis
    ? createRedisFeishuRegistrationStore(deps.channelRedis as unknown as ChannelRedisLike)
    : undefined;
  const channelService = createChannelService({
    store: channelStore,
    coordinator: channelCoordinator,
    router: channelRouter,
    ...(feishuRegistrationStore ? { feishuRegistrationStore } : {}),
    publicOrigin: input.appOrigin,
    fetchImpl: channelFetch,
    cloudMode: true,
    assertEncryptionReady: () => {
      channelCipher.getActiveKeyVersion();
    },
    resolveWorkspaceName: input.authStore.findWorkspaceById
      ? async (workspaceId) => (await input.authStore.findWorkspaceById!(workspaceId))?.name ?? null
      : undefined,
    hasWorkspaceMembership: async (workspaceId, userId) =>
      Boolean(await input.authStore.findMembership(workspaceId, userId)),
  });

  return {
    completeReview: (id, record) => completeFeishuPublication(id, record, {
      coordinator: channelCoordinator, store: channelStore, deploy: cloudChannelAdapters.channelDeploy,
      adapter: feishuAdapter, fetchImpl: channelFetch,
    }).catch(() => {
      logger.warn('Feishu publication could not be completed');
      return 'unavailable' as const;
    }),
    services: {
      channelService,
      channelCoordinator,
      channelTurnJobPort,
      personalAgentRuntime,
      closeChannelsOdi: close,
    },
    getReadiness: (redisHealthy: boolean): ChannelsReadinessStatus => {
      const encryptionReady = channelCipher.hasActiveKey();
      return {
        status: encryptionReady && (channelCoordinatorMode === 'local' || redisHealthy) ? 'ready' : 'degraded',
        encryption: encryptionReady ? 'ready' : 'unconfigured',
        coordinator: channelCoordinatorMode,
        gateway: 'worker_managed',
      };
    },
    mountRoutes: (app, authWithWelcome, rateLimiter) => {
      const channelsRouter = createChannelRoutes({ service: channelService, auth: authWithWelcome });
      app.route('/motion-api/channels', channelsRouter);
      app.route('/cloud-api/channels', channelsRouter);
      const personalAgentRouter = createPersonalAgentRoutes({
        runtime: personalAgentRuntime,
        auth: authWithWelcome,
        rateLimiter,
        forceRedactSecrets: true,
        patAuthEnabled: Boolean(config.PAT_AUTH_ENABLED),
        appOrigin: input.appOrigin,
        ...(input.isSynthetic ? { isSynthetic: input.isSynthetic } : {}),
      });
      app.route('/motion-api/personal-agent', personalAgentRouter);
      app.route('/cloud-api/personal-agent', personalAgentRouter);
    },
    close,
  };
}
