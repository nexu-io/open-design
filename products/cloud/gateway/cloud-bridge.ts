/**
 * Cloud bridge for conversations, games and Agent runtime directories (OPEND-5989).
 *
 * The cloud API (`src/entrypoints/api.ts`) authenticates the browser, then hands the raw Node
 * request and response to this module. The bridge runs the same `server.ts` handler the desktop
 * build uses, but against the caller's own data directory (one per workspace and user), so a
 * person only sees their own conversations and games, in a team workspace too.
 *
 * `server.ts` and its dependencies are loaded dynamically after the environment is prepared:
 * the deployment mode must be `cloud` before any of that code runs, otherwise it would start
 * local Agent CLIs on the server.
 */
import { constants } from 'node:fs';
import { access, mkdir, readdir } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { AmrPilotAuthClient, AmrPilotSession } from '../src/auth/amr-pilot-auth.ts';
import type { PilotTurnTokenIssuer } from '../src/auth/pilot-turn-grants.ts';
import type { PilotTurnStores } from '../src/contracts/pilot-turns.ts';
import type { ChatProjectStores } from '../src/contracts/agent-chat-projects.ts';
import { setChatProjectStore, setPilotWriteAccess } from './chat-project-bindings.ts';
import type {
  CloudDesignAppliedSystem,
  CloudDesignApplySystemCall,
  CloudDesignCreateCall,
  CloudDesignCreated,
  CloudGameCreateCall,
  CloudGameCreated,
  CloudGameToolCall,
} from './cloud/game-tools.ts';
import type { ConversationStoresByOwner } from '../src/contracts/agent-conversations.ts';
import type { SuperAgentCluster } from '../src/contracts/super-agent-cluster.ts';
import type { GameStoresByOwner } from '../src/contracts/game-store.ts';
import type { ScenarioStoresByOwner } from '../src/contracts/scenario-store.ts';
import type { GameTrailerStoresByOwner } from '../src/contracts/game-media.ts';
import type { DesignExportStore, DesignFileStore, DesignRecordsByOwner, DesignRecordStore } from '../src/contracts/design-store.ts';
import type { CloudAssetIndexCall } from '../src/mcp/tool-dispatcher.ts';
import type { PilotTurnClaims } from '../src/auth/pilot-turn-token.ts';
import type { RateLimitConsumer } from '../src/infra/request-rate-limit.ts';
import type { CloudTrackingBridgeActor, CloudTrackingBridgeHooks } from '../shared/cloud-tracking-bridge.ts';
import {
  getCloudTrackingBridge, installCloudTrackingBridgeHooks, rememberCloudTrackingActorForDir, runWithCloudTrackingActor,
} from './cloud-tracking-context.ts';
import { canonicalV2TurnId } from '../tracking/v2/contract.ts';
import { CloudError } from '../src/contracts/errors.ts';
import { remixStateCustomization } from '../shared/game-remix-inject.ts';
import { createPilotAuthorization } from './cloud/pilot/authorization.ts';
import { setPilotCatalog, type PilotCatalog } from './cloud/pilot/catalog.ts';
import { checkPilotDelivery } from './cloud/pilot/delivery.ts';
import { setPilotMediaTaskObserver, type ObservedRemoteMediaTask, type PilotMediaTaskObserver } from './cloud/pilot/media-observer.ts';
import { setLibraryAccess, type LibraryIndexInput, type LibraryVersionFile } from './cloud/shelf/library-index.ts';
import { runWithMotionProjectScope, setMotionProjectLister, setMotionProjectLookup, type CloudMotionProjectScope, type CloudMotionProjectSummary } from './cloud/motion-projects.ts';
import { setScenarioAccess, type ResolvedCloudScenarioAsset } from './cloud/scenario-runs.ts';
import { shelfGameMediaStore } from './cloud/shelf/game-media.ts';
import { cloudTrailerRunner, serveCloudTrailerMedia, type CloudTrailerServices } from './cloud/game-trailer.ts';
import { configuredRemixShelf } from './cloud/shelf-remix.ts';
import { setMotionDeliverableLookup, type MotionMetaResolver } from './cloud/motion-deliverables.ts';
import { cloudDataDir, cloudDataKey, isCloudDataOwner, listCloudDataOwners, type CloudDataOwner } from '../shared/cloud-data-dir.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import type { CloudChannelBridgePort } from '../src/channels/cloud-adapters.ts';
import { createCloudChannelBridgeMethods, type ChannelSuperAgentConversationManagerPort } from '../src/channels/cloud-bridge-turn.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { conversationDigest } from './conversation-digest.ts';

type ServerModule = typeof import('../server.ts');
type WorkspaceModule = typeof import('../workspace.ts');
type SuperAgentModule = typeof import('./super-agent.ts');

/** How often the bridge looks for cloud turns whose Pilot grant no process renews (OPEND-6259). */
export const PILOT_TURN_SCAN_MS = 60_000;

export type CloudBridgeOptions = {
  /**
   * Root of the pod-local working directory; each person gets the directory `shared/cloud-data-dir.ts` names.
   * With Shelf and PostgreSQL nothing in it has to outlive the pod (OPEND-6399).
   */
  dataDir: string;
  /** Public origin of the cloud app (`APP_PUBLIC_ORIGIN`). */
  publicOrigin: string;
  amrPilotAuth?: AmrPilotAuthClient;
  /**
   * Rebuilds a signed-in session from its token hash, so a cloud turn left by a restart is picked up and its Pilot
   * grant renewed while nobody has the conversation open (OPEND-6259). Without it turns are picked up on request only.
   */
  pilotSession?: (sessionKey: string, owner?: CloudDataOwner) => AmrPilotSession;
  /** Issues each Pilot turn's OpenGame MCP tokens (OPEND-6188); without it turns run without them. */
  pilotTurnTokens?: PilotTurnTokenIssuer;
  /** Hard limit of one Pilot turn (`PILOT_TURN_TIMEOUT_MINUTES`); `SUPER_AGENT_TURN_TIMEOUT_MS` without it. */
  pilotTurnLimitMs?: number;
  /**
   * Where turn holds and Pilot grants are kept, so every replica sees them (OPEND-6399); the api binds it to
   * PostgreSQL. Without it they stay in each person's data directory.
   */
  turns?: PilotTurnStores;
  /**
   * The projects each Agent conversation works on (OPEND-6489); the api binds it to PostgreSQL. Without it the Agent's
   * game tools are unavailable.
   */
  projects?: ChatProjectStores;
  /**
   * Whether a person may still change projects in their workspace (an editor or above). A cloud Agent session of
   * someone who may not mounts every project read-only (OPEND-6489). Without it projects are mounted as recorded.
   */
  pilotWriteAccess?: (owner: CloudDataOwner) => Promise<boolean>;
  /**
   * Where conversations, Agent preferences and upload records are kept, so every replica serves them (OPEND-6399);
   * the api binds it to PostgreSQL. Without it they stay in each person's data directory.
   */
  conversations?: ConversationStoresByOwner;
  /**
   * Cross-replica Redis Pub/Sub and Hash coordinator for live SSE streaming, user control routing (`stop`, `approve`,
   * `steer`, `remove`, session logout) and queued-message session keys (OPEND-6159).
   */
  cluster?: SuperAgentCluster;
  /**
   * Where game metadata and create and remix receipts are kept, so every replica serves the same games (OPEND-6399);
   * the api binds it to PostgreSQL. It applies only with Shelf, where the game files are; without it games stay in
   * each person's data directory.
   */
  games?: GameStoresByOwner;
  /**
   * Where trailer jobs are recorded, so every replica sees a running or finished trailer (OPEND-6399); the api binds
   * it to PostgreSQL. It applies only with Shelf, where the trailer video and playtest screenshots are kept.
   */
  trailers?: GameTrailerStoresByOwner;
  /**
   * The api services that record trailers on `worker-render` and render them with the cloud export (OPEND-6533).
   * Without them, a cloud trailer runs in the api process, which has no FFmpeg; the api always passes them.
   */
  trailerServices?: CloudTrailerServices;
  /**
   * Where Design Studio records, versions and receipts are kept (OPEND-6489); the api binds it to PostgreSQL. It
   * applies only with Shelf, where the design files are, together with `designPreviewBase`; without both, design
   * projects stay in each person's data directory and the api does not serve them.
   */
  designs?: DesignRecordsByOwner;
  /**
   * Contract 2 remote Design stores backed by the independent `opendesign-api` service over HTTP.
   * When provided, SuperAgent Design operations communicate exclusively via HTTP and never query
   * `public.design_*` or write Shelf directly.
   */
  remoteDesigns?: (owner: CloudDataOwner) => {
    records: DesignRecordStore;
    files: DesignFileStore;
    exports: DesignExportStore;
  };
  /** When true, mutating legacy `/motion-api/design/*` routes return 410 GONE after cutover to `/api/design/*`. */
  disableLegacyMotionDesignWrites?: boolean;
  /** The isolated preview origin path base of a person's design project, with a signed token (OPEND-6489). */
  designPreviewBase?: (owner: CloudDataOwner, projectId: string) => string;
  /** The workspace's asset library (OPEND-6234); the api binds it to its asset library service. */
  library?: {
    index(workspaceId: string, input: LibraryIndexInput, ownerUserId?: string): Promise<unknown>;
    queueCancelledOutputs(workspaceId: string, projectId: string, ownerUserId?: string): Promise<void>;
    versionFile(
      workspaceId: string,
      assetId: string,
      versionId: string,
      userId?: string,
    ): Promise<LibraryVersionFile | null>;
    resolveAsset?(
      workspaceId: string,
      ref: { assetId: string; versionId?: string },
      userId?: string,
    ): Promise<ResolvedCloudScenarioAsset | null>;
  };
  /** Saved OpenAds / Scenario workflow runs in PostgreSQL; enables Cloud Pilot workflow context and writeback. */
  scenarios?: ScenarioStoresByOwner;
  /** The Motion Skill and template catalog of the api's MCP tools (OPEND-6350); attached Skills and templates are checked against it. */
  motionCatalog?: PilotCatalog;
  resolveMotionDeliverableMeta?: MotionMetaResolver;
  /**
   * The workspace's Motion projects, which the api keeps in PostgreSQL (OPEND-6673, OPEND-6781): `find` checks one
   * non-trashed project by ID before a cloud turn starts, and `list` enumerates attachable Motion projects for the
   * workspace resource catalog.
   */
  motionProjects?: {
    find(workspaceId: string, projectId: string): Promise<{ title: string } | null>;
    list?(workspaceId: string, scope?: CloudMotionProjectScope): Promise<CloudMotionProjectSummary[]>;
  };
  /** Tracking v2 cloud hooks (work_created, work_usable_reached, turn_finished, feedback_submitted). */
  trackingHooks?: CloudTrackingBridgeHooks;
  /** Resolves tracking actor identity for an owner during background Pilot turn recovery after restart. */
  resolveTrackingActor?: (owner: CloudDataOwner) => Promise<CloudTrackingBridgeActor | null | undefined>;
  /** Observes an upstream AMR media task for live Cloud Pilot progress sync (OPEND-7941). */
  observeMediaTask?: (
    owner: CloudDataOwner,
    input: Parameters<PilotMediaTaskObserver>[0],
  ) => Promise<ObservedRemoteMediaTask | null>;
  /** Shared distributed rate limiter (Redis-backed in cloud) for game logic execution quotas across replicas. */
  rateLimiter?: RateLimitConsumer;
};

/** How one cloud request reaches `server.ts` beyond the owner it acts for. */
export type CloudBridgeRequestOptions = {
  /** A verified non-cookie OAuth bearer token: the caller sees only its own Motion projects (OPEND-6781). */
  oauthRestricted?: boolean;
};

export type CloudBridge = Required<CloudChannelBridgePort> & {
  saveChatUpload: import('../src/contracts/cloud-bridge-request.ts').SaveChatUpload;
  createOwnedGame(
    owner: CloudDataOwner,
    title: string,
    requestId: string,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<{ projectId: string; versionId: string }>;
  refreshGameDelivery(
    owner: CloudDataOwner,
    gameId: string,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<void>;
  importGameProp(owner: CloudDataOwner, gameId: string, catalogId: unknown, palette?: unknown): ReturnType<import('../game-projects.ts').GameProjects['importBuiltInProp']>;
  installGameRuntimeKits(owner: CloudDataOwner, gameId: string, kits: unknown): ReturnType<import('../game-projects.ts').GameProjects['installRuntimeKits']>;
  customizeGame(owner: CloudDataOwner, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  getShelfBinding(owner: CloudDataOwner, gameId: string): Promise<string | undefined>;
  serveTrailerMedia(owner: CloudDataOwner, gameId: string, request: Request): Promise<Response>;
  readModelFile: import('../src/routes/games/model-preview.ts').ReadModelFile;
  /**
   * A file of a person's design project as the isolated preview origin serves it (OPEND-6489): the current file, or
   * the one of version `?version=`, with the preview headers. Throws an Error with numeric `status` on failure.
   */
  previewDesignFile(owner: CloudDataOwner, projectId: string, filePath: string, params: URLSearchParams): Promise<{ body: Buffer; headers: Record<string, string> }>;
  designProjectsFor(owner: CloudDataOwner): Promise<unknown | null>;
  /** Runs one request through `server.ts` against the signed-in person's own data directory. */
  handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    owner: CloudDataOwner,
    session?: AmrPilotSession,
    trackingActor?: CloudTrackingBridgeActor,
    requestOptions?: CloudBridgeRequestOptions,
  ): Promise<void>;
  stopPilotSession(sessionKey: string): Promise<void>;
  /**
   * True while the Pilot turn the token names is still running for that chat and game. Throws a 503
   * `CloudError` while this instance shuts down, since it can no longer tell.
   */
  isPilotTurnActive(claims: PilotTurnClaims): Promise<boolean>;
  /**
   * Stops the Pilot turn the token names, when it is still running, because its person can no longer change
   * projects (OPEND-6489). The conversation shows `reason`.
   */
  stopPilotTurn(claims: PilotTurnClaims, reason: string): Promise<void>;
  /**
   * Runs one game tool against the Shelf revision Pilot committed. Throws an Error with numeric `status` (and
   * optional string `code`) on failure.
   */
  callGameTool(
    claims: PilotTurnClaims,
    call: CloudGameToolCall,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<unknown>;
  /** Creates or copies a game for the turn's conversation and mounts it into its Pilot session (OPEND-6489). */
  createGame(
    claims: PilotTurnClaims,
    call: CloudGameCreateCall,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<CloudGameCreated>;
  /** Creates a design project for the turn's conversation and mounts it into its Pilot session (OPEND-6489). */
  createDesign(
    claims: PilotTurnClaims,
    call: CloudDesignCreateCall,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<CloudDesignCreated>;
  /** Lists the games mounted in this Pilot conversation. */
  listGames(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Lists the Design projects mounted in this Pilot conversation. */
  listDesigns(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Returns current Shelf revision metadata for a mounted game. */
  getGameVersions(
    claims: PilotTurnClaims,
    call: { gameId: string; revisions: import('../src/auth/pilot-turn-token.ts').PilotShelfRevisions },
  ): Promise<Record<string, unknown>>;
  /** Reads metadata for a design project mounted in this Pilot conversation. */
  getDesign(claims: PilotTurnClaims, projectId: string, options?: { syncAgentChange?: boolean }): Promise<Record<string, unknown>>;
  /** Applies a catalog design system directly into a mounted writable Design project in Shelf. */
  applyDesignSystem(claims: PilotTurnClaims, call: CloudDesignApplySystemCall): Promise<CloudDesignAppliedSystem>;
  /** Indexes mounted game assets or a single conversation output in the workspace library. */
  indexGameAssets(
    claims: PilotTurnClaims,
    call: CloudAssetIndexCall,
  ): Promise<Record<string, unknown>>;
  /** Reads raw bytes of an upload attached to the active Pilot conversation for TV node binding (OPEND-8595). */
  readChatUploadBytes(
    claims: PilotTurnClaims,
    input: { uploadId: string; maxBytes?: number },
  ): Promise<{
    uploadId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    bytes: Buffer;
  }>;
  /**
   * Starts shutting down while requests keep being served: stops picking up other servers' conversation turns and
   * ends open conversation event streams so the HTTP server can drain. Call it before the server closes, `close()` after.
   */
  drain(): void;
  /** Stops accepting conversation requests and hands running conversations over; call it after the HTTP server drained. */
  close(): Promise<void>;
};

export class CloudBridgeConfigError extends Error {
  constructor(message: string) {
    super(`cloud bridge: ${message}`);
    this.name = 'CloudBridgeConfigError';
  }
}

/**
 * Validates the configuration and sets the environment `server.ts` reads.
 * Throws `CloudBridgeConfigError` instead of serving with a configuration that would misbehave.
 */
export function prepareCloudEnvironment(
  options: CloudBridgeOptions,
  env: NodeJS.ProcessEnv = process.env,
): { dataDir: string; publicOrigin: URL } {
  const dataDir = options.dataDir.trim();
  if (!dataDir) throw new CloudBridgeConfigError('APP_DATA_DIR is required');

  let publicOrigin: URL;
  try {
    publicOrigin = new URL(options.publicOrigin);
  } catch {
    throw new CloudBridgeConfigError(`APP_PUBLIC_ORIGIN is not a valid URL: "${options.publicOrigin}"`);
  }

  // `server.ts` reads these through the runtime environment. They are always derived from the
  // cloud configuration here, so operators never set them separately on the cloud app.
  const vars = runtimeEnv.with(env);
  vars.set('deploymentMode', 'cloud');
  vars.set('publicOrigin', publicOrigin.origin);
  vars.set('dataDir', path.resolve(dataDir));
  // The shared editor is a desktop feature; on macOS it would otherwise start with the server code.
  vars.set('sharedEditor', '0');
  return { dataDir: path.resolve(dataDir), publicOrigin };
}

/** Prepares the environment, checks the data disk and loads `server.ts`. */
export async function createCloudBridge(
  options: CloudBridgeOptions,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CloudBridge> {
  const { dataDir, publicOrigin } = prepareCloudEnvironment(options, env);
  setPilotCatalog(options.motionCatalog);
  try {
    await mkdir(path.join(dataDir, 'ws'), { recursive: true });
    await access(path.join(dataDir, 'ws'), constants.R_OK | constants.W_OK);
  } catch (error) {
    throw new CloudBridgeConfigError(
      `data directory "${dataDir}" is not writable (${(error as NodeJS.ErrnoException).code ?? String(error)})`,
    );
  }

  const shelf = configuredRemixShelf(env);
  const [server, workspace, superAgent, runtimes, games, gameToolsModule, pilotRun, gameRuntimeLimiter] = await Promise.all([
    import('../server.ts') as Promise<ServerModule>,
    import('../workspace.ts') as Promise<WorkspaceModule>,
    import('./super-agent.ts') as Promise<SuperAgentModule>,
    import('./agent-runtimes.ts'),
    import('../game-projects.ts'),
    import('./cloud/game-tools.ts'),
    import('./cloud/pilot/run.ts'),
    import('./game-runtime-limiter.ts'),
  ]);
  const remoteDesignStores = options.remoteDesigns
    ? {
        forOwner: options.remoteDesigns,
        previewBase: options.designPreviewBase,
        projects: await import('../design-projects.ts'),
        files: shelf ? await import('./cloud/shelf/design-files.ts') : undefined,
      }
    : undefined;
  const designStores = !remoteDesignStores && shelf && options.designs && options.designPreviewBase
    ? { records: options.designs, previewBase: options.designPreviewBase, ...await Promise.all([
        import('../design-projects.ts'), import('./cloud/shelf/design-files.ts'), import('./cloud/shelf/design-exports.ts'),
      ]).then(([projects, files, exports]) => ({ projects, files, exports })) }
    : undefined;
  const designEnabled = Boolean(remoteDesignStores || designStores);
  pilotRun.setPilotTurnTokenIssuer(options.pilotTurnTokens);
  pilotRun.setPilotTurnLimitMs(options.pilotTurnLimitMs);
  if (options.trackingHooks) {
    installCloudTrackingBridgeHooks(options.trackingHooks);
  }
  if (options.rateLimiter) {
    gameRuntimeLimiter.setGameLogicExecutionRateLimiter(options.rateLimiter);
  }
  if (runtimes.isLocalDirectEnabled(env)) {
    throw new CloudBridgeConfigError('local Agent CLIs are still enabled after setting the cloud deployment mode');
  }

  // The process-wide handler context is separate from authenticated Pilot access.
  const context: Parameters<ServerModule['handler']>[3] = {};
  const pilotAuthorization = options.amrPilotAuth && createPilotAuthorization(options.amrPilotAuth, env);
  const pilotSession = pilotAuthorization ? options.pilotSession : undefined;
  let closing = false;
  let draining = false;

  // Conversation services are cached per store object, so each person keeps one store for
  // the lifetime of the process. The store is created synchronously so concurrent first
  // requests of the same person share it.
  const stores = new Map<string, WorkspaceStore>();
  const storeFor = async (owner: CloudDataOwner): Promise<WorkspaceStore> => {
    const key = cloudDataKey(owner);
    let store = stores.get(key);
    if (!store) {
      store = new workspace.WorkspaceStore(cloudDataDir(dataDir, owner));
      games.gameProjectsFor(store.directory).setExecutionTenantKey(key);
      if (options.turns) superAgent.setPilotTurnStore(store.directory, options.turns.forOwner(owner));
      if (options.conversations) superAgent.setConversationStores(store.directory, options.conversations.forOwner(owner));
      if (options.projects) setChatProjectStore(store.directory, options.projects.forOwner(owner));
      const pilotWriteAccess = options.pilotWriteAccess;
      if (pilotWriteAccess) setPilotWriteAccess(store.directory, () => pilotWriteAccess(owner));
      if (options.cluster) superAgent.setSuperAgentCluster(store.directory, options.cluster.forOwner(owner));
      if (options.observeMediaTask) {
        const observe = options.observeMediaTask;
        setPilotMediaTaskObserver(store.directory, input => observe(owner, input));
      }
      if (pilotAuthorization && pilotSession) {
        superAgent.setSuperAgentPilotAccessResolver(
          store.directory,
          sessionKey => pilotAuthorization.access(pilotSession(sessionKey, owner)),
        );
      }
      if (shelf) {
        const projects = games.gameProjectsFor(store.directory);
        projects.setShelfClient(shelf, dataDir);
        const media = shelfGameMediaStore({ client: shelf, ownerKey: key });
        projects.setMediaStore(media);
        if (options.games) projects.setGameStore(options.games.forOwner(owner));
        if (options.trailers) {
          const trailers = options.trailers.forOwner(owner);
          projects.setTrailerStore(trailers);
          if (options.trailerServices) projects.setTrailerRunner(cloudTrailerRunner({ services: options.trailerServices, owner, trailers, media }));
        }
        if (designStores) {
          const library = options.library;
          designStores.projects.designProjectsFor(store.directory).setStores({
            records: designStores.records.forOwner(owner),
            files: designStores.files.shelfDesignFiles({ client: shelf, ownerKey: key }),
            exports: designStores.exports.shelfDesignExports({
              client: shelf, ownerKey: key, index: designStores.records.exportsForOwner(owner),
            }),
            previewBase: projectId => designStores.previewBase(owner, projectId),
            // A library asset placed in a design is read from the person's library in Shelf.
            readAsset: library ? designStores.files.shelfDesignAssets({
              client: shelf, versionFile: (assetId, versionId) => library.versionFile(owner.workspaceId, assetId, versionId, owner.userId),
            }) : undefined,
            local: false,
          });
        }
      } else if (runtimeEnv.with(env).get('prismEnv')) {
        games.gameProjectsFor(store.directory).setShelfRemixWriter(async () => {
          throw new games.GameError('Shelf storage for template remixes is not configured', 503);
        });
      }
      if (remoteDesignStores) {
        const remote = remoteDesignStores.forOwner(owner);
        const library = options.library;
        remoteDesignStores.projects.designProjectsFor(store.directory).setStores({
          records: remote.records,
          files: remote.files,
          exports: remote.exports,
          previewBase: remoteDesignStores.previewBase
            ? projectId => remoteDesignStores.previewBase!(owner, projectId)
            : projectId => `/motion-api/design/raw/${encodeURIComponent(projectId)}/`,
          readAsset: shelf && library && remoteDesignStores.files
            ? remoteDesignStores.files.shelfDesignAssets({
                client: shelf,
                versionFile: (assetId, versionId) => library.versionFile(owner.workspaceId, assetId, versionId, owner.userId),
              })
            : undefined,
          local: false,
        });
      }
      const resolveMeta = options.resolveMotionDeliverableMeta;
      if (resolveMeta) setMotionDeliverableLookup(store.directory, cards => resolveMeta(owner, cards));
      const motionProjects = options.motionProjects;
      if (motionProjects) {
        setMotionProjectLookup(store.directory, projectId => motionProjects.find(owner.workspaceId, projectId));
        if (motionProjects.list) {
          // The scope is the caller's, known only while one request runs (OPEND-6781).
          setMotionProjectLister(store.directory, scope => motionProjects.list!(owner.workspaceId, scope));
        }
      }
      const library = options.library;
      if (library) {
        setLibraryAccess(store.directory, {
          index: input => library.index(owner.workspaceId, input, owner.userId),
          queueCancelledOutputs: projectId => library.queueCancelledOutputs(owner.workspaceId, projectId, owner.userId),
          versionFile: (assetId, versionId) => library.versionFile(owner.workspaceId, assetId, versionId, owner.userId),
        });
      }
      const scenarios = options.scenarios;
      if (scenarios) {
        setScenarioAccess(store.directory, {
          records: scenarios.forOwner(owner),
          designStudioEnabled: designEnabled,
          publicOrigin: publicOrigin.origin,
          ...(library?.resolveAsset
            ? { resolveAsset: ref => library.resolveAsset!(owner.workspaceId, ref, owner.userId) }
            : {}),
        });
      }
      stores.set(key, store);
    }
    await mkdir(store.directory, { recursive: true });
    return store;
  };

  // Cloud turns whose grant is kept but renewed by no process: one left by a restart, or one whose process
  // could not reach Pilot. Each is picked up with the session of the person who started it.
  let scanning: Promise<void> | undefined;
  const ownersWithDetachedTurns = async (): Promise<CloudDataOwner[]> => {
    if (options.turns) return options.turns.listDetached();
    const owners: CloudDataOwner[] = [];
    for (const owner of await listCloudDataOwners(dataDir)) {
      const grants = await readdir(path.join(cloudDataDir(dataDir, owner), 'super-agent', 'pilot-grants')).catch(() => /* fail-open: missing dir */ []);
      if (grants.length) owners.push(owner);
    }
    return owners;
  };
  const ensureOwnerTrackingActor = async (owner: CloudDataOwner, dir: string): Promise<CloudTrackingBridgeActor | undefined> => {
    const existing = getCloudTrackingBridge(dir);
    if (existing) return existing.actor;
    if (!options.resolveTrackingActor) return undefined;
    const resolved = await options.resolveTrackingActor(owner).catch(() => /* fail-open: best-effort recovery actor */ null);
    if (resolved) {
      rememberCloudTrackingActorForDir(dir, resolved);
      return resolved;
    }
    return undefined;
  };
  const resumeDetachedPilotTurns = async (session: (sessionKey: string, owner?: CloudDataOwner) => AmrPilotSession) => {
    for (const owner of await ownersWithDetachedTurns()) {
      if (closing || draining) return;
      const store = await storeFor(owner);
      const recoveredActor = await ensureOwnerTrackingActor(owner, store.directory);
      await runWithCloudTrackingActor(recoveredActor, store.directory, () =>
        superAgent.superAgentConversations(store).resumeDetachedPilotTurns(sessionKey =>
          server.superAgentRuntimeFor(store, context, publicOrigin.origin, pilotAuthorization!.access(session(sessionKey, owner)))));
    }
  };
  const scanPilotTurns = () => {
    if (closing || draining || scanning || !pilotSession) return;
    scanning = resumeDetachedPilotTurns(pilotSession)
      .catch(error => console.warn('[cloud-bridge] Could not pick up cloud turns', { error: (error as Error)?.message }))
      .finally(() => { scanning = undefined; });
  };
  const scanTimer = pilotSession ? setInterval(scanPilotTurns, PILOT_TURN_SCAN_MS) : undefined;
  scanTimer?.unref();
  scanPilotTurns();

  const stopLocalPilotSession = async (sessionKey: string) => {
    await Promise.all([
      pilotAuthorization?.revokeSession(sessionKey),
      ...[...stores.values()].map(store => superAgent.superAgentConversations(store).stopPilotSession(sessionKey)),
    ]);
  };

  const resumeDetachedOwnerTurn = async (owner: CloudDataOwner, chatId: string) => {
    if (closing || draining || !pilotSession || !isCloudDataOwner(owner)) return;
    const store = await storeFor(owner);
    const recoveredActor = await ensureOwnerTrackingActor(owner, store.directory);
    const storedGrant = options.turns
      ? await options.turns.forOwner(owner).readGrant(chatId).catch(() => /* fail-open: fallback to detached scan */ null)
      : null;
    if (storedGrant?.sessionKey) {
      await runWithCloudTrackingActor(recoveredActor, store.directory, () =>
        superAgent.superAgentConversations(store).resumePilot(
          chatId,
          server.superAgentRuntimeFor(store, context, publicOrigin.origin, pilotAuthorization!.access(pilotSession(storedGrant.sessionKey, owner))),
        ));
      return;
    }
    await runWithCloudTrackingActor(recoveredActor, store.directory, () =>
      superAgent.superAgentConversations(store).resumeDetachedPilotTurns(sessionKey =>
        server.superAgentRuntimeFor(store, context, publicOrigin.origin, pilotAuthorization!.access(pilotSession(sessionKey, owner)))));
  };

  const [releaseSessionRevoked, releaseTurnDetached] = await Promise.all([
    options.cluster
      ? options.cluster.subscribeSessionRevoked(sessionKey => {
          if (!closing) void stopLocalPilotSession(sessionKey).catch(() => { /* fail-open: best-effort local stop */ });
        })
      : Promise.resolve(undefined),
    options.cluster && pilotSession
      ? options.cluster.subscribeTurnDetached((owner, chatId) => {
          if (!closing && !draining) {
            void resumeDetachedOwnerTurn(owner, chatId).catch(error => {
              console.warn('[cloud-bridge] Could not pick up detached cloud turn', {
                chatId,
                error: (error as Error)?.message,
              });
            });
          }
        })
      : Promise.resolve(undefined),
  ]);

  const gameTools = gameToolsModule.createCloudGameTools({ storeFor, shelf, projects: options.projects });

  const runWithPilotTurnActor = async <T>(
    claims: PilotTurnClaims,
    fn: () => Promise<T>,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<T> => {
    const owner: CloudDataOwner = { workspaceId: claims.workspaceId, userId: claims.userId };
    if (!isCloudDataOwner(owner)) return fn();
    const store = await storeFor(owner);
    if (trackingActor) {
      return runWithCloudTrackingActor(trackingActor, store.directory, fn);
    }
    const baseActor = await ensureOwnerTrackingActor(owner, store.directory);
    if (!baseActor) return fn();
    const turnId = canonicalV2TurnId(claims.turnId);
    const pilotActor: CloudTrackingBridgeActor = {
      ...baseActor,
      caller: 'own_agent',
      chatId: claims.chatId,
      ...(turnId ? { turnId } : {}),
      traceId: turnId ?? baseActor.traceId ?? claims.chatId,
    };
    return runWithCloudTrackingActor(pilotActor, store.directory, fn);
  };

  return {
    async createOwnedGame(owner, title, requestId, trackingActor) {
      if (!isCloudDataOwner(owner)) throw new games.GameError('Invalid workspace', 400);
      if (!shelf) throw new games.GameError('Shelf storage is unavailable', 503);
      const store = await storeFor(owner);
      const resolvedActor = trackingActor ?? await ensureOwnerTrackingActor(owner, store.directory);
      const { game } = await runWithCloudTrackingActor(resolvedActor, store.directory, () =>
        games.gameProjectsFor(store.directory).create({
          prompt: title, genre: null, style: null, setting: null, multiplayer: false, requestId,
        }, title),
      );
      if (!game.shelfRevision) throw new games.GameError('The game has no confirmed Shelf version', 503);
      return { projectId: game.id, versionId: game.shelfRevision };
    },
    async refreshGameDelivery(owner, gameId, trackingActor) {
      if (!isCloudDataOwner(owner)) throw new games.GameError('Invalid workspace', 400);
      const store = await storeFor(owner);
      const resolvedActor = trackingActor ?? await ensureOwnerTrackingActor(owner, store.directory);
      const service = games.gameProjectsFor(store.directory);
      let delivered: string | undefined;
      const delivery = await runWithCloudTrackingActor(resolvedActor, store.directory, () =>
        checkPilotDelivery({ games: service, gameId, shelf: shelf ?? null, onDelivered: revision => { delivered = revision; } }),
      );
      if (delivery === 'unreadable' || delivery === 'not-in-shelf') throw new games.GameError('Cannot refresh the game delivery', 503);
      // Delivered files make the game ready only when they pass validation (OPEND-6782). A retry after the files
      // could not be read finds them unchanged and checks the last delivered revision again.
      if (delivery === 'unchanged') delivered ??= (await service.get(gameId)).deliveredShelfRevision;
      if (!delivered) return;
      try { await service.promoteIfValid(gameId, delivered); }
      catch { throw new games.GameError('Cannot check the delivered game files', 503); }
    },
    async importGameProp(owner, gameId, catalogId, palette) {
      const store = await storeFor(owner);
      return games.gameProjectsFor(store.directory).importBuiltInProp(gameId, catalogId, palette);
    },
    async installGameRuntimeKits(owner, gameId, kits) {
      const store = await storeFor(owner);
      return games.gameProjectsFor(store.directory).installRuntimeKits(gameId, kits);
    },
    async customizeGame(owner, args) {
      if (!isCloudDataOwner(owner)) throw new games.GameError('Invalid workspace', 400);
      const store = await storeFor(owner);
      const service = games.gameProjectsFor(store.directory);
      const id = String(args.id);
      return args.subAction === 'get'
        ? service.getRemixState(id).then(card => ({ ...card, customization: remixStateCustomization(card.remixState, card.remix) }))
        : service.updateRemixState(id, args.customization, typeof args.shelfRevision === 'string' ? args.shelfRevision : undefined);
    },
    async getShelfBinding(owner, gameId) {
      if (!isCloudDataOwner(owner)) return undefined;
      const store = await storeFor(owner);
      return games.gameProjectsFor(store.directory).getShelfBinding(gameId);
    },
    async saveChatUpload(owner, file, bytes) {
      if (closing) throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down');
      if (!isCloudDataOwner(owner)) throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace');
      const store = await storeFor(owner);
      return superAgent.superAgentConversations(store).saveUploadedFile(
        file.name, bytes, file.mimeType, file.relativePath, file.chatId,
      );
    },
    async serveTrailerMedia(owner, gameId, request) {
      if (!isCloudDataOwner(owner)) throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace');
      const store = await storeFor(owner);
      return serveCloudTrailerMedia(games.gameProjectsFor(store.directory), gameId, request);
    },
    async readModelFile(owner, file, limit) {
      if (closing || !isCloudDataOwner(owner)) throw new CloudError('FORBIDDEN', 'Invalid workspace');
      const store = await storeFor(owner);
      const agent = superAgent.superAgentConversations(store);
      if ('upload' in file) {
        const meta = await agent.uploadMeta(file.upload);
        if (!meta || meta.sizeBytes > limit) return;
        return (await agent.readUploadedFile(file.upload)).buffer;
      }
      const { resolveAuthorizedWorkspaceRoots, openTaskWorkspaceFile, superAgentFileRootsFor } =
        await import('./super-agent-workspace.ts');
      const storeDir = (store.workspaceStore ?? store).directory;
      const chat = file.chatId ? await agent.get(file.chatId) : undefined;
      const { roots } = await resolveAuthorizedWorkspaceRoots({
        storeDir, chatId: file.chatId, chat, rootId: file.rootId,
        registry: superAgentFileRootsFor(storeDir), requireScope: true, allowCustomRoots: false,
      });
      const opened = await openTaskWorkspaceFile(roots, file.rootKey, file.path, { storeDir });
      try {
        if (opened.sizeBytes > limit) return;
        return await opened.handle.readFile();
      } finally {
        await opened.handle.close();
      }
    },
    async previewDesignFile(owner, projectId, filePath, params) {
      const designModule = remoteDesignStores?.projects ?? designStores?.projects;
      if (!designModule) throw new CloudError('NOT_FOUND', 'Design Studio is not available on this server.');
      if (!isCloudDataOwner(owner)) throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace');
      const store = await storeFor(owner);
      const { body, mime } = await designModule.designProjectsFor(store.directory).readRawFile(projectId, filePath, params.get('version'));
      return { body: designModule.designPreviewBody(body, mime, params), headers: designModule.designPreviewHeaders(mime, 'no-store') };
    },
    async designProjectsFor(owner) {
      const designModule = remoteDesignStores?.projects ?? designStores?.projects;
      if (!designModule || !isCloudDataOwner(owner)) return null;
      const store = await storeFor(owner);
      return designModule.designProjectsFor(store.directory);
    },
    async handleRequest(req, res, owner, session, trackingActor, requestOptions) {
      if (closing) {
        res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"code":"SHUTTING_DOWN"}');
        return;
      }
      if (!isCloudDataOwner(owner)) {
        res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"code":"INVALID_WORKSPACE"}');
        return;
      }
      // Without its PostgreSQL/Shelf or remote opendesign-api stores, design projects would land on this replica's own disk.
      if (!designEnabled && /^\/(?:motion|cloud)-api\/design(?:\/|$)/.test(req.url ?? '')) {
        res.writeHead(501, { 'Content-Type': 'application/json' }).end('{"code":"FEATURE_DEFERRED_P2"}');
        return;
      }
      if (
        options.disableLegacyMotionDesignWrites &&
        req.method &&
        !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase()) &&
        /^\/(?:motion|cloud)-api\/design(?:\/|$)/.test(req.url ?? '')
      ) {
        res.writeHead(410, { 'Content-Type': 'application/json' }).end(
          '{"code":"LEGACY_DESIGN_API_RETIRED","error":"Legacy /motion-api/design writes are retired; use /api/design/*."}',
        );
        return;
      }
      const store = await storeFor(owner);
      // `server.ts` only accepts its own host and requires Origin to match Host on writes.
      // The cloud app has one public origin, so requests are handled as if they arrived on it
      // even when a proxy rewrote the Host header.
      req.headers.host = publicOrigin.host;
      const pilotAccess = pilotAuthorization?.access(session);
      // An OAuth agent only reaches the workspace's Motion projects of its own person (OPEND-6781).
      const motionScope: CloudMotionProjectScope | undefined = requestOptions?.oauthRestricted
        ? { restrictToOwnerUserId: owner.userId }
        : undefined;
      await runWithMotionProjectScope(motionScope, () =>
        runWithCloudTrackingActor(trackingActor, store.directory, () =>
          server.handler(req, res, store, context, pilotAccess),
        ),
      );
    },
    async isPilotTurnActive(claims) {
      // Shutting down says nothing about the turn: another instance carries it on (OPEND-6432). Answering
      // "ended" would make Pilot wind the turn down and a refresh revoke its grant; 503 is retried instead.
      if (closing) throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down');
      return gameTools.isPilotTurnActive(claims);
    },
    async stopPilotTurn(claims, reason) {
      // Another instance carries the turn on while this one shuts down; its next MCP call stops it there.
      if (closing) return;
      await gameTools.stopPilotTurn(claims, reason);
    },
    async callGameTool(claims, call, trackingActor) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return runWithPilotTurnActor(claims, () => gameTools.callGameTool(claims, call), trackingActor);
    },
    async createGame(claims, call, trackingActor) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return runWithPilotTurnActor(claims, () => gameTools.createGame(claims, call), trackingActor);
    },
    async createDesign(claims, call, trackingActor) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return runWithPilotTurnActor(claims, () => gameTools.createDesign(claims, call), trackingActor);
    },
    async listGames(claims, listOptions) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.listGames(claims, listOptions);
    },
    async listDesigns(claims, listOptions) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.listDesigns(claims, listOptions);
    },
    async getGameVersions(claims, call) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.getGameVersions(claims, call);
    },
    async getDesign(claims, projectId, options) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.getDesign(claims, projectId, options);
    },
    async applyDesignSystem(claims, call) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.applyDesignSystem(claims, call);
    },
    async indexGameAssets(claims, call) {
      if (closing) throw new games.GameError('The server is shutting down', 503, 'SHUTTING_DOWN', false);
      return gameTools.indexGameAssets(claims, call);
    },
    async readChatUploadBytes(claims, input) {
      if (closing) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'The server is shutting down', { status: 503, applied: false });
      }
      const chatId = typeof claims?.chatId === 'string' ? claims.chatId.trim() : '';
      if (!chatId) {
        throw new CloudError('FORBIDDEN', 'Chat upload binding requires an active Pilot conversation.', {
          status: 403,
          applied: false,
        });
      }
      const owner = { workspaceId: claims.workspaceId, userId: claims.userId };
      if (!isCloudDataOwner(owner)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid workspace', { status: 400, applied: false });
      }
      const store = await storeFor(owner);
      try {
        return await superAgent.superAgentConversations(store).readChatUploadBytes(chatId, input.uploadId, input.maxBytes);
      } catch (err) {
        const status = typeof (err as { status?: unknown })?.status === 'number' ? ((err as { status: number }).status) : undefined;
        const errCode = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined;
        const message = err instanceof Error ? err.message : 'Failed to read chat upload.';
        if (status === 403) {
          throw new CloudError('FORBIDDEN', message, { status: 403, applied: false });
        }
        if (status === 404 || errCode === 'UPLOAD_NOT_FOUND') {
          throw new CloudError('NOT_FOUND', message, { status: 404, applied: false });
        }
        if (status === 413) {
          throw new CloudError('INVALID_ARGUMENT', message, { status: 413, applied: false });
        }
        console.warn('[cloud-bridge] Failed to read chat upload from storage', {
          uploadId: input.uploadId,
          error: message,
        });
        throw new CloudError('STORAGE_ERROR', 'Failed to read chat upload from storage.', { status: 503, applied: false });
      }
    },
    ...createCloudChannelBridgeMethods({
      isClosing: () => closing,
      resolveOwnerSessionContext: async (owner, session) => {
        const store = await storeFor(owner);
        return {
          directory: store.directory,
          manager: superAgent.superAgentConversations(store) as unknown as ChannelSuperAgentConversationManagerPort,
          createRuntime: () => server.superAgentRuntimeFor(store, context, publicOrigin.origin, pilotAuthorization?.access(session)),
        };
      },
      ensureOwnerTrackingActor, runWithTrackingActor: runWithCloudTrackingActor, digestChat: conversationDigest,
    }),
    async stopPilotSession(sessionKey) {
      await stopLocalPilotSession(sessionKey);
      await options.cluster?.publishSessionRevoked(sessionKey).catch(() => { /* fail-open: best-effort cluster broadcast */ });
    },
    drain() {
      draining = true;
      clearInterval(scanTimer);
      for (const store of stores.values()) superAgent.superAgentConversations(store).endEventStreams();
    },
    async close() {
      closing = true;
      if (options.rateLimiter && gameRuntimeLimiter.gameLogicExecutionLimiter.getRateLimiter() === options.rateLimiter) {
        gameRuntimeLimiter.setGameLogicExecutionRateLimiter(undefined);
      }
      clearInterval(scanTimer);
      await scanning;
      await Promise.allSettled(
        [...stores.values()].map(store => superAgent.superAgentConversations(store).close()),
      );
      for (const store of stores.values()) {
        setPilotMediaTaskObserver(store.directory, undefined);
        setMotionDeliverableLookup(store.directory, undefined);
      }
      await Promise.allSettled([
        releaseSessionRevoked?.(),
        releaseTurnDetached?.(),
        options.cluster?.close(),
      ]);
    },
  };
}
