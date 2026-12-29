import { setTimeout as delay } from 'node:timers/promises';
import { BRAND } from '../../../packages/opentv-shared/brand.ts';
import { withTraceSampling } from './providers/amr-request.ts';
import { prepareDesktopEnvironment } from './desktop-tools.ts';
import { sessionProfile } from './mcp/session.ts';
import { validateLoopbackMcpEndpoint } from './mcp/endpoint.ts';
import { apiSession, listenerOrigin, matchesToken, mcpSession, sessionToken } from './local-auth.ts';
import { GenerationTrace } from './generation-tracking.ts';
import { waitForProxyOrAbort } from '../../../packages/opentv-shared/desktop-startup.ts';
import { deferDesktopNetwork, installDesktopNetwork } from './desktop-proxy.ts';
import { cleanupLocalIntegrations } from './mcp/cleanup.ts';
import { ChildProcessRegistry, withJobSignal } from './child-processes.ts';
import { ArchiveTooLarge, receiveArchive } from './projects/archive-upload.ts';
import { fileValidator } from './file-cache.ts';
import { desktopRuntimeConfig, type RuntimeConfigStore } from './signed-config/store.ts';
import { defaultRuntimeConfig } from '../../../packages/opentv-shared/runtime-config.ts';
import { guardApiRequests, hasEmptyBody, localRequestPort, mediaType, peerSocket } from './request-guard.ts';
import { monitorDesktopStalls, monitorHeap, watchDesktopParent } from './desktop-watchdog.ts';
import { membershipRoutes } from './tv-membership.ts';
import { rechargeRoutes } from './recharge.ts';
import { desktopPolicy, desktopConsentChanged, desktopFailure, desktopFault, desktopRequest, monitorDesktopFaults } from './desktop-diagnostics.ts';
import { mountLazyVoice } from './lazy-voice.ts';
import { goPricing } from './go-pricing.ts';
import { getOpenTvPricingConfig } from './pricing-cms.ts';
import { catalogQuery } from './providers/catalog-query.ts';
import { desktopSecrets, KeychainUnavailableError } from './providers/desktop-secrets.ts';
import { rendererPolicy } from './renderer-policy.ts';
import { getRequestListener } from '@hono/node-server';
import { createServer as createHttpServer, type Server } from 'node:http';
import { httpShutdown } from './http-shutdown.ts';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { registerExamplePreviews, registerProductCovers } from './example-previews.ts';
import { createLink } from './agent-models/link.ts';
import { agentRoutes } from './agent-models/routes.ts';
import { createAgentService } from './agent-models/service.ts';
import { mcpArgs, REPO_ROOT } from './paths.ts';
import { Hono, type Context } from 'hono';
import { basePath } from 'hono/route';
import { bodyLimit } from 'hono/body-limit';
import {
  classifyDiagnosticError,
  createDiagnosticsZip,
  diagnosticsDownloadFilename,
  DiagnosticsRecorder,
  healthVersion,
  type DiagnosticSubsystems,
} from './diagnostics.ts';
import { OPENTV_STARS_REPOSITORY, readGithubStars } from './github-stars.ts';
import { optimizeNodePrompt, translateNodePrompt } from './prompt-optimizer.ts';
import { withApiEnvironment } from '../../../packages/opentv-shared/api-environment.ts';
import { markDownstreamStale } from '../../../packages/opentv-shared/canvas-graph.ts';
import type {
  AgentTurnFeedback,
  AspectRatio,
  AssetCategory,
  AssetKind,
  AssetRef,
  AssetRole,
  CanvasDocument,
  CanvasNode,
  EditorTimelineClip,
  EditorTimelineState,
  ImportedBlockedNode,
  LocalAgentInfo,
  MaterialCategory,
  ModelModality,
  NodeType,
  ProjectExportOptions,
  ProjectMetadata,
  ProviderSaveInput,
  ProviderTestInput,
  UserSettingsConfig,
  WorkflowTemplate,
} from '../../../packages/opentv-shared/types.ts';
import {
  clearAgentDiscoveryCache,
  deleteCustomAgent,
  discoverLocalAgents,
  inspectLocalAgent,
  saveCustomAgent,
} from './agents/discovery.ts';
import { confirmRun, reviewRun } from './workflows/run-review.ts';
import type { RunConfirmation } from '../../../packages/opentv-shared/run-review.ts';
import { type ExpectedVideoSpecs, parseWorkflowScope } from '../../../packages/opentv-shared/workflow-scope.ts';
import type { CreateSessionInput, UpdateAgentSessionPatch } from '../../../packages/opentv-shared/agent-session-utils.ts';
import { AgentRuntime, readSwitchedAgentModel, type SendAgentMessageInput } from './agents/runtime.ts';
import { closeEventStreamOnAbort, emitEvent, eventBus } from './events.ts';
import { managedSessionRecovery, syncStartupIntegrations, waitForStartupMcpReady } from './mcp/startup.ts';
import { checkHttpMcpEndpoint, checkStdioMcpTransport, type StdioMcpTransportConfig } from './mcp/doctor.ts';
import {
  inspectMcpHostStatuses,
  McpSetupError,
  OPENTV_INSTALLER_APP_VERSION,
  resolveExternalNodeRuntime,
  setupMcpHost,
  syncInstalledMcpHosts,
  uninstallMcpHost,
} from './mcp/hosts.ts';
import { startupMaintenance, announceDesktopReady, announceEmbeddedReady } from './desktop-startup.ts';
import {
  clearRuntimeStateIfOwned,
  DEFAULT_OPENTV_PORT,
  resolveRuntimeStatePath,
  desktopProfileId,
  writeRuntimeState,
} from './mcp/runtime-state.ts';
import {
  buildEditorSrt,
  buildSrtFromCues,
  ffmpegMedia,
  getMediaToolStatus,
  type MediaProbeResult,
  type StitchAudioInput,
  type StitchClipInput,
  type SubtitleCue,
} from './media/ffmpeg.ts';
import { reviewCaptions } from './media/review-captions.ts';
import { assetThumbnail } from './media/thumbnails.ts';
import { assertValidMediaInputs, inspectCanvasMediaHealth } from './media/validate-media.ts';
import type { ConsumedMediaRef, MediaInputKind } from '../../../packages/opentv-shared/node-validation.ts';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';
import { assetResponse, serializeAssets } from './asset-response.ts';
import { isSafeRelativeAssetPath } from '../../../packages/opentv-shared/asset-urls.ts';
import { storedAsset } from './projects/asset-paths.ts';
import { computeUsageAnalytics } from './projects/analytics.ts';
import { exportProjectZip, importProjectZip, MAX_ARCHIVE_BYTES, streamProjectZip } from './projects/archive.ts';
import { extractProjectEntities } from './projects/entities.ts';
import {
  inferAssetKindFromFilename,
  isCanonicalProjectId,
  mimeTypeFromFilename,
  ProjectStore,
  type UserDataScope,
  clientProject,
} from './projects/store.ts';
import { loadGraphModels, normalizeCanvasMedia } from './projects/account-models.ts';
import { ProjectSchemaError } from './projects/schema.ts';
import { injectPrismBootstrapIntoHtml, type PrismTemplateCatalog, type PrismTemplateCatalogOptions } from './projects/prism-templates.ts';
import { TemplateStore } from './projects/templates.ts';
import { ProjectWatcher } from './projects/watcher.ts';
import { cancelLocalH3, getLocalH3LaunchStatus, setLocalH3InstallPolicy, startLocalH3, stopLocalH3 } from './providers/h3-install.ts';
import { connectLocalH3Provider, type ConnectLocalH3Input } from './providers/h3-connect.ts';
import { runLocalH3Doctor } from './providers/local-video.ts';
import {
  createWorkflowProviderAdapter, getProviderService, loadLocalEnvOnce, MissingProviderCredentialsError, ProviderService,
} from './providers/store.ts';
import { isModelAvailable } from '../../../packages/opentv-shared/model-capabilities.ts';
import { currentTextTarget } from './agents/text-target.ts';
import { VideoRecoveryAccessError } from './providers/errors.ts';
import { cancelPendingLogin, getCachedAccountUserId } from './providers/opendesign.ts';
import { SkillStore, SkillStoreError, type SkillStoreOptions } from './skills/store.ts';
import {
  ALLOWED_SKILL_TEXT_EXTENSIONS,
  isSkillCategory,
  isSkillExecutionBoundary,
  isSkillMediaType,
  type SkillCategory,
  type SkillExecutionBoundary,
  type SkillMediaType,
  type SkillOrigin,
} from '../../../packages/opentv-shared/skill-catalog.ts';
import {
  extractRequestTrackingContext,
  OpenTvTracker,
  type OpenTvTrackerOptions,
} from './tracking.ts';
import { observeConnection } from './connection-tracking.ts';
import { resolveProjectCreateTracking } from './tracking-inputs.ts';
import { injectTrackingRuntimeConfigIntoHtml } from '../../../packages/opentv-shared/tracking-config.ts';
import { injectUiPreferencesIntoHtml, parseUiPreferenceSource } from '../../../packages/opentv-shared/ui-preferences.ts';
import { lazyRemake, mountLazyRemake } from './remake/lazy.ts';
import { lazyInteractive, mountLazyInteractive } from './interactive/lazy.ts';
import { HttpJobs, archiveDisposition, operationFailure, type JobLimits } from './workflows/http-jobs.ts';
import { editorDimensions, editorRenderSettings } from './workflows/editor-render.ts';
import { NodeValidationError, WorkflowExecutor } from './workflows/executor.ts';

const __filename = fileURLToPath(import.meta.url);

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

export interface ServerOptions {
  jobLimits?: JobLimits;
  // Standalone owns the entire local store. A hosted adapter must supply
  // authorization before sharing a backend between users.
  canAccessProject?: (request: Request, projectId: string) => boolean;
  // Hosted browser origins, e.g. ['https://studio.example']. When omitted,
  // the gateway must strip client forwarding headers and set its public authority.
  trustedOrigins?: readonly string[];
  // Resolve both IDs from an authenticated host session. Missing identity
  // hides private libraries, including unowned standalone data.
  getUserDataScope?: (request: Request) => UserDataScope | undefined;
  port?: number;
  host?: string;
  projectsDir?: string;
  templatesPath?: string;
  membershipConfig?: Parameters<typeof membershipRoutes>[2];
  prismCatalog?: PrismTemplateCatalog | PrismTemplateCatalogOptions;
  configPath?: string;
  webDistDir?: string;
  enableWatcher?: boolean;
  writeRuntimeState?: boolean;
  runtimeStatePath?: string;
  runtimeConfig?: RuntimeConfigStore;
  initialProxy?: Promise<void>;
  tracking?: OpenTvTrackerOptions;
  skills?: SkillStoreOptions;
  skillStore?: SkillStore;
}

export interface OpenTvServerHandle {
  apiToken?: string;
  app: Hono;
  server: Server;
  port: number;
  host: string;
  url: string;
  store: ProjectStore;
  templateStore: TemplateStore;
  skillStore: SkillStore;
  providers: ProviderService;
  executor: WorkflowExecutor;
  agentRuntime: AgentRuntime;
  watcher: ProjectWatcher;
  tracker: OpenTvTracker;
  listen: (port?: number, host?: string) => Promise<{ port: number; url: string }>;
  close: () => Promise<void>;
}

function resolveRequestOrigin(req: Request, fallbackUrl: string): string {
  const host = req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto') || 'http';
    return `${proto}://${host}`;
  }
  return fallbackUrl;
}

// The new asynchronous composer, queued follow-ups and the blocking API
// share one contract. The client cannot supply a transport URL or signal.
function readAgentInput(raw: unknown, projectId: string): SendAgentMessageInput | undefined {
  const body = raw as SendAgentMessageInput;
  if (!body || typeof body.content !== 'string'
    || (body.singleReference !== undefined && (typeof body.singleReference !== 'string' || body.singleReference.length > 8000))
    || (body.mode !== undefined && !['auto', 'canvas-only', 'plan'].includes(body.mode))
    || (body.permissionMode !== undefined && !['auto', 'on-request'].includes(body.permissionMode))
    || (body.followUpMode !== undefined && !['queue', 'steer'].includes(body.followUpMode))
    || (body.canvasId !== undefined && (typeof body.canvasId !== 'string' || !body.canvasId.trim()))
    || (body.expectedRevision !== undefined && typeof body.expectedRevision !== 'string')
    || (body.attachments !== undefined && !Array.isArray(body.attachments))
    || (body.mentions !== undefined && !Array.isArray(body.mentions))
    || (body.skillIds !== undefined && (!Array.isArray(body.skillIds)
      || body.skillIds.length > 16
      || body.skillIds.some(id => typeof id !== 'string' || !id.trim())))
    || (body.selectedNodeIds !== undefined && (!Array.isArray(body.selectedNodeIds)
      || body.selectedNodeIds.some(id => typeof id !== 'string' || !id.trim())))) return;
  const { content, agentId, modelId, reasoning, mode, permissionMode, followUpMode, mentions, skillIds,
    selectedNodeIds, expectedRevision, explicitSettings, choiceCardResponse, canvasId, requestId } = body;
  return {
    content, singleReference: body.singleReference, agentId, modelId, reasoning, mode, permissionMode, followUpMode, mentions,
    ...(skillIds?.length ? { skillIds: skillIds.map(id => id.trim()) } : {}),
    selectedNodeIds, expectedRevision, explicitSettings, choiceCardResponse, canvasId, requestId,
    attachments: body.attachments?.map(asset => storedAsset(asset, projectId)),
  };
}

function dimensionsForAspectRatio(aspectRatio: AspectRatio | undefined): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:3':
      return { width: 1440, height: 1080 };
    case '3:4':
      return { width: 1080, height: 1440 };
    case '9:16':
    case 'auto':
    default:
      return { width: 1080, height: 1920 };
  }
}

export async function createServer(
  options: ServerOptions = {},
): Promise<OpenTvServerHandle> {
  loadLocalEnvOnce(REPO_ROOT);

  const host = options.host ?? '127.0.0.1';
  const configuredPort =
    options.port ?? Number(process.env.OPENTV_PORT || process.env.PORT || DEFAULT_OPENTV_PORT);
  const webDistDir = path.resolve(
    options.webDistDir ?? path.join(REPO_ROOT, 'web', 'dist'),
  );

  const store = new ProjectStore(options.projectsDir, { hosted: !!options.canAccessProject });
  const env = process.env;
  const desktopApp = env.OPENTV_DESKTOP_APP === '1';
  const apiToken = desktopApp ? sessionToken() : undefined;
  const mcpToken = desktopApp ? sessionToken() : undefined;
  const templateStore = new TemplateStore(options.templatesPath, options.prismCatalog);
  const runtime = options.canAccessProject ? undefined : options.runtimeConfig ?? desktopRuntimeConfig();
  const config = () => runtime?.current() ?? defaultRuntimeConfig;
  const skillStore =
    options.skillStore ??
    new SkillStore({
      ...options.skills,
      ...(runtime && { hostedCatalogEnabled: () => runtime.current().featureFlags.hostedSkillsCatalogEnabled }),
      ...(options.canAccessProject ? { includeCustom: false } : {}),
    });

  const watcher = new ProjectWatcher(250);
  store.onWrite = (projectId: string) => {
    watcher.markInternalWrite(projectId);
  };
  const providers = options.configPath ? new ProviderService(options.configPath) : getProviderService();

  let initialPolicy: Promise<void> | undefined;
  const autoDetect = () => !initialPolicy && config().killSwitches?.localAgentsAutoDetect !== false;
  const h3Enabled = () => !initialPolicy && config().killSwitches?.localH3Install !== false;
  if (runtime) setLocalH3InstallPolicy(providers, h3Enabled);
  const unavailable = (c: Context) => c.json({ error: 'Temporarily disabled' }, 503, { 'Cache-Control': 'no-store' });

  const tracker = new OpenTvTracker({
    configFilePath: providers.configPath, configDir: path.dirname(providers.configPath),
    getUserId: getCachedAccountUserId, ...options.tracking,
  });
  const readPublicOrigin = () => process.env.OPENTV_PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
  const isDirectLoopback = (req: Request) => !['x-forwarded-for', 'x-forwarded-host', 'forwarded'].some((h) => req.headers.has(h));
  const isLocalStudio = (c: Context) => !options.canAccessProject && !/^https?:\/\//i.test(readPublicOrigin() ?? '') && !!localRequestPort(c.req.raw, peerSocket(c)) && isDirectLoopback(c.req.raw);

  // Capture only the validated, consented identity at submission. A queued
  // turn may run after the user has switched accounts or left the page.
  function turnTelemetry(request: Request): Pick<SendAgentMessageInput, 'onTurnFinished' | 'trackingContext'> {
    try {
      const attribution = extractRequestTrackingContext(request);
      if (!tracker.isActive() || attribution.dnt) return { trackingContext: attribution };
      const userId = (options.tracking?.getUserId ?? getCachedAccountUserId)() ?? null;
      const ctx = { ...attribution, userId };
      return {
        trackingContext: ctx,
        onTurnFinished: result => tracker.trackTurnFinished({ ...result, ctx }),
      };
    } catch {
      return {};
    }
  }

  const diagnosticsRecorder = new DiagnosticsRecorder(150, desktopFailure);
  const failure = (scope: 'job' | 'mcp' | 'template_sync' | 'pricing_sync') =>
    (error: unknown) => diagnosticsRecorder.record({ scope, errorCategory: classifyDiagnosticError(error).category });
  const executor = new WorkflowExecutor(
    store,
    createWorkflowProviderAdapter(providers),
    options.jobLimits,
    tracker,
    failure('job'),
  );

  const jobs = new HttpJobs(executor, options.jobLimits);
  let currentBaseUrl = listenerOrigin(host, configuredPort || DEFAULT_OPENTV_PORT);
  // The Studio CLI runs on the same machine as this server. Hosted clients
  // can arrive through a different site, protocol and port.
  const localMcpUrl = (address: string, port: number) => {
    const loopback = address === 'localhost' ? 'localhost' : address.includes(':') ? '[::1]' : '127.0.0.1';
    return `http://${loopback}:${port}/mcp`;
  };
  const session = () => mcpToken ? { endpoint: currentBaseUrl + '/mcp', token: mcpToken } : undefined;
  const shouldWriteRuntimeState =
    options.writeRuntimeState ?? process.env.OPENTV_WRITE_RUNTIME_STATE === '1';
  const desktop = desktopSecrets && desktopApp
    ? { profile: desktopProfileId(providers.configPath), instance: randomUUID() } : undefined;
  const instance = desktop?.instance ?? (desktopApp ? randomUUID() : undefined);
  const runtimeStatePath = options.runtimeStatePath ?? resolveRuntimeStatePath();
  const mcpHostOptions = () => ({
    repoRoot: REPO_ROOT, projectsDir: store.projectsRoot, appVersion: OPENTV_INSTALLER_APP_VERSION, session: session(),
  });
  let startupMcpReady: Promise<void> = Promise.resolve();
  let failedMcpHosts: string[] = [];
  let newMcpHosts: string[] = [];
  const agentRuntime = new AgentRuntime({
    autoDetect,
    projectStore: store,
    providers,
    executor,
    templateStore,
    tracker,
    skillStore,
    mcpUrl: localMcpUrl(host, configuredPort || DEFAULT_OPENTV_PORT),
    repoRoot: REPO_ROOT,
  });

  const app = new Hono();
  const server = createHttpServer(getRequestListener(app.fetch));
  const http = httpShutdown(server);
  app.use('*', http.guard);
  const children = new ChildProcessRegistry();
  app.use('*', (c, next) => children.run(() => withTraceSampling(c.req.raw.headers.get('traceparent'),
    () => !extractRequestTrackingContext(c.req.raw).dnt && tracker.isActive(), next)));
  if (apiToken) app.use(standaloneApiPrefix + '/*', apiSession(apiToken));
  if (mcpToken) app.use('/mcp', mcpSession(mcpToken));
  // Also covers /api/opentv and the independently mounted billing and remake routes.
  app.use(standaloneApiPrefix + '/*', guardApiRequests(!!options.canAccessProject, options.trustedOrigins));
  const { markPending, proxyPending } = deferDesktopNetwork(app, options.initialProxy, () => http.signal);
  const api = new Hono();

  // Capture sanitized HTTP 4xx/5xx telemetry into the in-memory diagnostics ring buffer.
  api.use('*', async (c, next) => {
    const startedAt = Date.now();
    await next();
    const status = c.res.status;
    if (status < 400) return;
    let code: unknown;
    let errorText: unknown;
    const contentType = c.res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      try {
        const cloned = await c.res.clone().json() as Record<string, unknown>;
        code = cloned?.code;
        errorText = cloned?.error;
      } catch {
        // Ignore unparseable error payloads.
      }
    }
    const classified = classifyDiagnosticError(
      typeof errorText === 'string' ? `HTTP ${status} ${errorText}` : `HTTP ${status}`,
    );
    diagnosticsRecorder.record({
      scope: 'http',
      method: c.req.method,
      route: c.req.path,
      status,
      durationMs: Date.now() - startedAt,
      code,
      errorCategory: classified.category,
    });
  });

  const agentModels = createAgentService({
    link: createLink(() => providers.getAgentLinkProfile()),
  });
  const maintenance = startupMaintenance(store, options.enableWatcher === false ? undefined : watcher,
    options.jobLimits?.tempRoot, () => agentModels.recover());
  // Embedded users of createServer can call app.request without ever listening.
  if (!desktopApp) await maintenance.start();
  api.use('/agent-models/*', async (_, next) => { await maintenance.recoverOnce(); await next(); });
  api.route('/agent-models', agentRoutes(agentModels));

  // Global error handler
  app.onError((err, c) => {
    const recordServerError = (status: number, code?: unknown) => {
      const classified = classifyDiagnosticError(err instanceof Error ? `HTTP ${status} ${err.message}` : `HTTP ${status}`);
      diagnosticsRecorder.record({
        scope: 'server_error',
        method: c.req.method,
        route: c.req.path,
        status,
        code,
        errorName: err instanceof Error ? err.constructor?.name || err.name : 'Error',
        errorCategory: classified.category,
        stack: err instanceof Error ? err.stack : undefined,
      });
    };
    if (err instanceof KeychainUnavailableError) {
      return c.json({ error: err.message, code: err.code }, 503);
    }
    if (err instanceof VideoRecoveryAccessError) {
      recordServerError(err.status, 'video_recovery_access');
      return c.json({ error: err.message, code: 'video_recovery_access' }, err.status);
    }
    const failure = operationFailure(err);
    if (failure) {
      const { status, ...details } = failure;
      recordServerError(status, (details as { code?: unknown }).code);
      return c.json({ error: err.message, ...details }, status);
    }
    if (err instanceof ProjectSchemaError) {
      recordServerError(400, 'project_schema_error');
      return c.json({ error: err.message }, 400);
    }
    if (err instanceof McpSetupError) {
      recordServerError(err.statusCode, err.code);
      return c.json(
        {
          error: err.message,
          code: err.code,
        },
        err.statusCode as 400 | 409,
      );
    }
    if (err instanceof SkillStoreError) {
      recordServerError(err.statusCode, err.code);
      return c.json(
        {
          error: err.message,
          code: err.code,
        },
        err.statusCode as 400 | 404 | 409 | 500 | 502 | 503,
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes('not found') || message.includes('Not found')
      ? 404
      : message.includes('Unsafe') || message.includes('Invalid') || message.includes('Cannot')
        ? 400
        : 500;
    recordServerError(status);
    return c.json({ error: message }, status);
  });

  // ==================== HEALTH & SSE ====================

  api.get('/update-readiness', (c) => c.json({
    idle: jobs.idleForUpdate && !agentRuntime.hasActiveTurns,
  }, 200, { 'Cache-Control': 'no-store' }));

  api.get('/health', async (c) => {
    if (instance) c.header('X-OpenTV-Instance', instance);
    if (apiToken && !matchesToken(c.req.raw.headers.get('X-OpenTV-Token'), apiToken)) {
      c.header('X-OpenTV-Auth', 'required');
      return c.json({ ok: true, version: healthVersion(), pid: process.pid });
    }
    const media = c.req.query('media') === '0' ? {} : await getMediaToolStatus();
    return c.json({
      ok: true,
      version: healthVersion(),
      ...(desktopApp ? { pid: process.pid } : {}),
      projectsDir: store.projectsRoot,
      ...media,
    });
  });

  api.get('/github-stars', async (c) => {
    const data = await readGithubStars();
    if (!data) {
      return c.json({ repository: OPENTV_STARS_REPOSITORY, stars: null, available: false });
    }
    return c.json(data);
  });

  api.get('/tracking/config', (c) => {
    return c.json(tracker.getBrowserRuntimeConfig({ includeDeviceId: isLocalStudio(c), request: c.req.raw }), 200, { 'Cache-Control': 'no-store' });
  });

  const allowed = (c: Context, id: string) => options.canAccessProject?.(c.req.raw, id) ?? true;
  // File lookups normalize project IDs, whereas event and job filters compare them verbatim.
  const canReadProject = (c: Context, id: string) => isCanonicalProjectId(id) && allowed(c, id);
  if (options.canAccessProject) {
    app.use('*', (c, next) => store.withUserDataScope(options.getUserDataScope?.(c.req.raw), next));
    // These entry points discover projects without a project ID in the route.
    const scopeProjects = (c: Context, next: () => Promise<void>) =>
      store.withProjectAccess(id => canReadProject(c, id), next);
    api.on('GET', ['/projects', '/assets', '/analytics/usage', '/agent/tasks'], scopeProjects);
    api.on('POST', ['/projects', '/projects/link', '/projects/import', '/projects/from-template'], scopeProjects);
    app.use('/api/remake/*', scopeProjects);
    app.use(`${standaloneApiPrefix}/interactive/*`, scopeProjects);
    app.use(`${hostedApiPrefix}/interactive/*`, scopeProjects);
  }
  api.use('/projects/:id/*', async (c, next) => {
    // Hono also matches creation endpoints as :id. Neither has an existing project.
    if (c.req.method === 'POST' && ['import', 'from-template'].some(route =>
      c.req.path === `${basePath(c)}/projects/${route}`)) return next();
    if (!canReadProject(c, c.req.param('id'))) return c.notFound();
    await next();
  });
  api.get('/events', (c) => {
    // A reconnect on an in-flight keep-alive socket can outlive server.close().
    if (http.signal.aborted) return c.body(null, 204, { Connection: 'close' });
    const scope = c.req.query('projectId');
    if (scope && !allowed(c, scope)) return c.notFound();
    const prefix = basePath(c);
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (evt: { type: string; [key: string]: unknown }) => {
          if (closed) return;
          const chunk = `event: ${evt.type}\ndata: ${serializeAssets(evt, prefix)}\n\n`;
          controller.enqueue(encoder.encode(chunk));
        };

        sendEvent({
          type: 'connected',
          timestamp: new Date().toISOString(),
          payload: { ok: true },
        });

        unsubscribe = eventBus.subscribe((evt) => {
          if (evt.type === 'job:progress' && (!scope || scope !== evt.projectId)) return;
          if (evt.projectId && !allowed(c, evt.projectId)) return;
          // Navigation and billing notices also reach other authorized project views.
          const globalNotice = evt.type === 'project:updated' || evt.type === 'studio:open'
            || (evt.type === 'agent:error' && evt.payload?.billing);
          if (!globalNotice && evt.projectId && scope !== evt.projectId) return;
          try {
            if (evt.type === 'project:updated' && evt.payload?.project) {
              sendEvent({ ...evt, payload: { ...evt.payload, project: clientProject(evt.payload.project as ProjectMetadata) } });
            } else {
              sendEvent(evt as unknown as { type: string; [key: string]: unknown });
            }
          } catch {
            cleanup();
          }
        });

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            cleanup();
          }
        }, process.env.OPENTV_DESKTOP_APP === '1' ? 60_000 : 15_000);

        closeEventStreamOnAbort(c.req.raw.signal, http.signal, controller, cleanup);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  });

  // ==================== PROJECTS ====================

  // A locked keychain must not hold up the canvas. Let any migration finish in the background.
  const startupDraftScope = (c: Context) => !options.canAccessProject && c.req.header('X-OpenTV-Draft-Scope') === '1'
    ? Promise.race([providers.getCanvasDraftScope(), delay(400, undefined, { ref: false })]).catch(() => undefined)
    : undefined;

  api.get('/projects', async (c) => {
    const warnings = new Set<string>();
    const projects = await store.listProjects((message) => warnings.add(message));
    return c.json({ projects: projects.map(clientProject), warnings: warnings.size ? [...warnings] : undefined });
  });

  api.post('/projects', c => store.withProjectCreation(async () => {
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      kind?: ProjectMetadata['kind'];
      aspectRatio?: AspectRatio;
      description?: string;
      rootDir?: string;
      initialPrompt?: string; draftId?: string; source?: string; entryId?: string;
      tags?: string[];
    };

    const result = body.rootDir?.trim()
      ? await store.linkFolder(body.rootDir.trim(), {
          name: body.name,
          kind: body.kind,
          aspectRatio: body.aspectRatio,
        })
      : await store.createProject({
          id: body.id, name: body.name || '未命名创作项目', kind: body.kind,
          aspectRatio: body.aspectRatio, description: body.description, tags: body.tags,
        });

    if (body.initialPrompt?.trim() && result.canvas.nodes.length === 0) {
      const updated = await store.addNode(result.project.id, result.canvas.id, {
        type: 'director',
        position: { x: 140, y: 140 },
        data: {
          label: 'AI 导演台',
          prompt: body.initialPrompt.trim(),
          aspectRatio: result.project.aspectRatio,
        },
      });
      result.canvas = updated.canvas;
    }

    if (options.enableWatcher !== false) {
      watcher.watchProject(result.project);
    }

    emitEvent({
      type: 'project:updated',
      projectId: result.project.id,
      payload: { project: result.project },
    });

    tracker.trackWorkCreated({
      workId: result.project.id, draftId: body.draftId, ...resolveProjectCreateTracking(body),
      kind: result.project.kind, aspectRatio: result.project.aspectRatio, caller: 'ui',
      ctx: extractRequestTrackingContext(c.req.raw),
    });

    return c.json({ ...result, project: clientProject(result.project), draftScope: await startupDraftScope(c) }, 201);
  }));

  api.post('/projects/link', async (c) => {
    const body = (await c.req.json()) as {
      rootDir: string;
      name?: string;
      kind?: ProjectMetadata['kind'];
      aspectRatio?: AspectRatio;
    };
    if (!body?.rootDir?.trim()) {
      return c.json({ error: 'rootDir is required' }, 400);
    }
    const result = await store.linkFolder(body.rootDir.trim(), {
      name: body.name,
      kind: body.kind,
      aspectRatio: body.aspectRatio,
    });
    if (options.enableWatcher !== false) {
      watcher.watchProject(result.project);
    }
    emitEvent({
      type: 'project:updated',
      projectId: result.project.id,
      payload: { project: result.project },
    });
    tracker.trackWorkCreated({
      workId: result.project.id,
      source: 'link_folder',
      kind: result.project.kind,
      aspectRatio: result.project.aspectRatio,
      caller: 'ui',
      ctx: extractRequestTrackingContext(c.req.raw),
    });
    return c.json({ ...result, project: clientProject(result.project) }, 201);
  });

  api.post('/projects/import', async (c) => {
    let upload;
    try {
      const incoming = (c.env as { incoming?: Readable } | undefined)?.incoming;
      upload = await receiveArchive(c.req.raw, MAX_ARCHIVE_BYTES, incoming);
    } catch (error) {
      if (error instanceof ArchiveTooLarge) return c.json({ error: error.message }, 413);
      return c.json({ error: 'Failed to receive ZIP file' }, 400);
    }
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'import', message: '正在导入项目包', dispose: upload.dispose }, async ({ progress, signal }) => {
      const result = await store.withProjectCreation(() => importProjectZip(store, upload.file, {
        name: upload.name, signal,
        onProgress: percent => progress(percent, percent < 70 ? '正在解压项目包' : '正在保存项目'),
      }));
      progress(90, '正在注册项目');
      if (options.enableWatcher !== false) {
        watcher.watchProject(result.project);
      }
      emitEvent({
        type: 'project:updated',
        projectId: result.project.id,
        payload: { project: result.project },
      });
      tracker.trackWorkCreated({
        workId: result.project.id,
        source: 'import_zip',
        kind: result.project.kind,
        aspectRatio: result.project.aspectRatio,
        caller: 'ui',
        ctx,
      });
      let blockedNodes: ImportedBlockedNode[] | undefined;
      try {
        const graphModels = await loadGraphModels(providers, result.canvas.nodes.map((n) => n.data));
        const report = graphModels?.report(result.canvas.nodes);
        if (report?.blockedNodes?.length) {
          blockedNodes = report.blockedNodes;
        }
      } catch {
        // Non-fatal: import must still succeed if provider catalog check fails
      }
      return { ...result, ...(blockedNodes ? { blockedNodes } : {}) };
    }, 201);
  });

  api.get('/projects/:id', async (c) => {
    const project = await store.getProject(c.req.param('id'));
    await store.readAssetIndex(project.rootDir);
    const canvases = await store.readCanvases(project, c.req.query('includeAllCanvases') === '1');
    const activeCanvas = canvases.find(cv => cv.id === project.activeCanvasId) ?? canvases[0];
    return c.json({ project: clientProject(project), canvases, activeCanvas, draftScope: await startupDraftScope(c) }, 200, { 'Cache-Control': 'no-store' });
  });

  const handleProjectUpdate = async (c: { req: { param: (k: string) => string; json: () => Promise<unknown> }; json: (d: unknown) => Response }) => {
    const projectId = c.req.param('id');
    const patch = (await c.req.json()) as Partial<
      Pick<
        ProjectMetadata,
        'name' | 'description' | 'kind' | 'aspectRatio' | 'activeCanvasId' | 'coverAssetPath' | 'entities' | 'tags'
      >
    >;
    const project = await store.updateProject(projectId, patch);
    emitEvent({
      type: 'project:updated',
      projectId: project.id,
      payload: { project },
    });
    return c.json({ project: clientProject(project) });
  };

  api.patch('/projects/:id', handleProjectUpdate);
  api.put('/projects/:id', handleProjectUpdate);

  api.post('/prompt/optimize', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      nodeType?: NodeType;
      mode?: string;
      aspectRatio?: AspectRatio;
      locale?: string;
      styleHints?: string[];
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return c.json({ error: 'Prompt is required' }, 400);
    }
    const validNodeTypes: NodeType[] = [
      'text',
      'script',
      'image',
      'video',
      'director',
      'editor',
      'audio',
      'stage3d',
    ];
    const nodeType: NodeType = validNodeTypes.includes(body.nodeType as NodeType)
      ? (body.nodeType as NodeType)
      : 'text';
    const result = await optimizeNodePrompt(
      createWorkflowProviderAdapter(providers),
      {
        prompt,
        nodeType,
        mode: typeof body.mode === 'string' ? body.mode : undefined,
        aspectRatio: body.aspectRatio,
        locale: typeof body.locale === 'string' ? body.locale : undefined,
        styleHints: Array.isArray(body.styleHints)
          ? body.styleHints.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 6)
          : undefined,
      },
      c.req.raw.signal,
    );
    return c.json(result);
  });

  api.post('/prompt/translate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      prompt?: string;
      nodeType?: NodeType;
      targetLang?: 'zh' | 'en';
    };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      return c.json({ error: 'Prompt is required' }, 400);
    }
    const result = await translateNodePrompt(
      createWorkflowProviderAdapter(providers),
      {
        prompt,
        nodeType: body.nodeType,
        targetLang: body.targetLang === 'zh' || body.targetLang === 'en' ? body.targetLang : undefined,
      },
      c.req.raw.signal,
    );
    return c.json(result);
  });

  api.post('/projects/:id/extract-entities', async (c) => {
    const projectId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      canvasId?: string;
      nodeId?: string;
      createCharacterNodes?: boolean;
      createMaterialPresets?: boolean;
      model?: string;
    };
    return jobs.run(c, { kind: 'extract-entities', projectId, canvasId: body.canvasId, cancellable: true, message: '正在提取实体' }, async ({ signal, progress }) => {
      const result = await extractProjectEntities(
        store,
        createWorkflowProviderAdapter(providers),
        projectId,
        {
          signal,
          onPersist: () => progress(85, '正在保存实体', false),
          text: body.text,
          canvasId: body.canvasId,
          sourceNodeId: body.nodeId,
          createCharacterNodes: body.createCharacterNodes,
          createMaterialPresets: body.createMaterialPresets,
          model: body.model,
        },
      );
      return { ...result, project: clientProject(result.project) };
    });
  });

  api.delete('/projects/:id', async (c) => {
    const projectId = c.req.param('id');
    const deleteFiles = c.req.query('deleteFiles') === 'true';
    watcher.unwatchProject(projectId);
    await store.deleteProject(projectId, { deleteFiles });
    emitEvent({
      type: 'project:updated',
      projectId,
      payload: { deleted: true },
    });
    return c.json({ ok: true });
  });

  api.on(['POST', 'GET'], '/projects/:id/export', async (c) => {
    if (c.req.method !== 'POST' && c.req.query('wait') !== '1') {
      return c.json({ error: 'Submit exports with POST' }, 405, { Allow: 'POST' });
    }
    const projectId = c.req.param('id');
    const body = c.req.method === 'POST'
      ? ((await c.req.json().catch(() => ({}))) as { mode?: unknown; includeSessions?: unknown })
      : {};
    const rawMode = body.mode ?? c.req.query('mode');
    const rawIncludeSessions = body.includeSessions ?? c.req.query('includeSessions');
    const exportOpts: ProjectExportOptions = {};
    if (rawMode === 'lightweight' || rawMode === 'full') {
      exportOpts.mode = rawMode;
    }
    if (typeof rawIncludeSessions === 'boolean') {
      exportOpts.includeSessions = rawIncludeSessions;
    } else if (rawIncludeSessions === '0' || rawIncludeSessions === 'false') {
      exportOpts.includeSessions = false;
    } else if (rawIncludeSessions === '1' || rawIncludeSessions === 'true') {
      exportOpts.includeSessions = true;
    }
    const canAccessProject = (id: string) => allowed(c, id);
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'export', projectId, exportOptions: exportOpts, cancellable: true, message: '正在打包项目' }, async ({ jobId, progress, signal }) => {
      const finishExport = tracker.startExport({ workId: projectId, exportKind: 'project_zip', ctx });
      try {
        let result;
        if (jobId) {
          const { filename, stream } = await streamProjectZip(store, projectId, percent => progress(percent, '正在压缩项目'), exportOpts, canAccessProject, signal);
          result = await jobs.archive(jobId, projectId, filename, stream, signal);
        } else {
          const { buffer, filename } = await exportProjectZip(store, projectId, exportOpts, canAccessProject);
          result = new Response(new Uint8Array(buffer), {
            headers: {
              'Content-Type': 'application/zip',
              'Content-Disposition': archiveDisposition(filename, projectId),
              'Content-Length': String(buffer.length),
            },
          });
        }
        finishExport({ outcome: 'success' });
        return result;
      } catch (error) {
        finishExport({ outcome: signal.aborted ? 'cancelled' : 'failure', error });
        throw error;
      }
    });
  });

  // ==================== CANVASES ====================

  api.get('/projects/:id/canvases', async (c) => {
    const projectId = c.req.param('id');
    const canvases = await store.readCanvases(await store.getProject(projectId), true);
    return c.json({ canvases });
  });

  api.post('/projects/:id/canvases', async (c) => {
    const projectId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      duplicateFromCanvasId?: string;
      nodes?: CanvasDocument['nodes'];
      edges?: CanvasDocument['edges'];
    };
    const canvas = body.duplicateFromCanvasId
      ? await store.duplicateCanvas(projectId, body.duplicateFromCanvasId, body.name)
      : await store.createCanvas(projectId, {
          name: body.name,
          nodes: body.nodes,
          edges: body.edges,
        });

    const project = await store.getProject(projectId);
    emitEvent({
      type: 'project:updated',
      projectId,
      payload: { project },
    });
    emitEvent({
      type: 'canvas:updated',
      projectId,
      canvasId: canvas.id,
      payload: { canvas },
    });
    return c.json({ canvas }, 201);
  });

  api.get('/projects/:id/canvases/:cid', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const rawCanvas = await store.getCanvas(projectId, canvasId);
    const canvas = await executor.reconcileCanvasExecutionState(rawCanvas);
    await normalizeCanvasMedia(providers, canvas.nodes);
    return c.json({ canvas });
  });

  api.on(['GET', 'POST'], '/projects/:id/canvases/:cid/media-health', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const project = await store.getProject(projectId);
    let canvas = await store.getCanvas(projectId, canvasId);
    let assets: ConsumedMediaRef[] | undefined;
    if (c.req.method === 'POST') {
      // fail-open: request body is optional; fall back to scanning canvas assets when omitted or non-JSON
      const body = (await c.req.json().catch(() => ({}))) as {
        canvas?: CanvasDocument;
        assets?: Array<{ kind?: unknown; relativePath?: unknown; label?: unknown }>;
      };
      if (body.canvas && typeof body.canvas === 'object' && Array.isArray(body.canvas.nodes)) {
        canvas = body.canvas;
      }
      if (Array.isArray(body.assets) && body.assets.length <= 1000) {
        const validKinds = new Set<MediaInputKind>(['image', 'video', 'audio']);
        assets = [];
        for (const item of body.assets) {
          if (
            !item ||
            typeof item !== 'object' ||
            typeof item.kind !== 'string' ||
            !validKinds.has(item.kind as MediaInputKind) ||
            typeof item.relativePath !== 'string' ||
            !item.relativePath.trim()
          ) {
            continue;
          }
          assets.push({
            kind: item.kind as MediaInputKind,
            relativePath: item.relativePath.trim(),
            label: typeof item.label === 'string' && item.label.trim()
              ? item.label.trim()
              : path.basename(item.relativePath.trim()),
          });
        }
      }
    }
    const mediaHealth = await inspectCanvasMediaHealth(store, project, canvas, {
      signal: c.req.raw.signal,
      assets,
    });
    return c.json({ mediaHealth }, 200, { 'Cache-Control': 'no-store' });
  });

  api.put('/projects/:id/canvases/:cid', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const body = (await c.req.json()) as Partial<
      Pick<CanvasDocument, 'name' | 'nodes' | 'edges' | 'viewport' | 'consistencyLock'>
    > & { expectedRevision?: string; clientSaveId?: string; preserveLipsyncConflicts?: boolean };
    const headerRevision = c.req
      .header('if-match')
      ?.trim()
      .replace(/^W\//i, '')
      .replace(/^"|"$/g, '')
      .trim();
    const expectedRevision = body.expectedRevision?.trim() || headerRevision || undefined;
    const { canvas } = await store.mutateCanvas(
      projectId,
      canvasId,
      (existing) => ({
        patch: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.nodes !== undefined
            ? { nodes: executor.mergeClientCanvasNodes(existing, body.nodes) }
            : {}),
          ...(body.edges !== undefined ? { edges: body.edges } : {}),
          ...(body.viewport !== undefined ? { viewport: body.viewport } : {}),
          ...(body.consistencyLock !== undefined
            ? { consistencyLock: body.consistencyLock }
            : {}),
        },
        meta: undefined,
      }),
      { expectedRevision, preserveLipsyncConflicts: body.preserveLipsyncConflicts === true },
    );
    emitEvent({
      type: 'canvas:updated',
      projectId,
      canvasId,
      payload: {
        canvas,
        ...(typeof body.clientSaveId === 'string' && /^[\w-]{1,64}$/.test(body.clientSaveId)
          ? { clientSaveId: body.clientSaveId } : {}),
      },
    });
    return c.json({ canvas });
  });

  api.post('/projects/:id/canvases/:cid/duplicate', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    const canvas = await store.duplicateCanvas(projectId, canvasId, body.name);
    emitEvent({
      type: 'canvas:updated',
      projectId,
      canvasId: canvas.id,
      payload: { canvas },
    });
    return c.json({ canvas }, 201);
  });

  api.delete('/projects/:id/canvases/:cid', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const result = await store.deleteCanvas(projectId, canvasId);
    try {
      await agentRuntime.stopCanvasSessions(projectId, canvasId);
    } catch {
      // Canvas deletion already succeeded; keep cleanup failures non-fatal.
    }
    const project = await store.getProject(projectId);
    emitEvent({
      type: 'project:updated',
      projectId,
      payload: { project },
    });
    return c.json({ ok: true, activeCanvasId: result.activeCanvasId, project: clientProject(project) });
  });

  // ==================== ASSETS ====================

  api.get('/assets', async (c) => {
    const kind = (c.req.query('kind') as AssetKind | undefined) || undefined;
    const category =
      (c.req.query('category') as AssetCategory | undefined) || undefined;
    const assets = await store.listAssets(undefined, { kind, category });
    return assetResponse(c, { assets });
  });

  api.get('/projects/:id/assets', async (c) => {
    const projectId = c.req.param('id');
    const kind = (c.req.query('kind') as AssetKind | undefined) || undefined;
    const category =
      (c.req.query('category') as AssetCategory | undefined) || undefined;
    const assets = await store.listAssets(projectId, { kind, category });
    return assetResponse(c, { assets });
  });

  api.post('/projects/:id/assets/copy', async (c) => {
    const projectId = c.req.param('id');
    const { sourceProjectId, relativePath } = await c.req.json<{ sourceProjectId: string; relativePath: string }>();
    if (typeof sourceProjectId !== 'string' || !sourceProjectId || !isSafeRelativeAssetPath(relativePath)) {
      return c.json({ error: 'A source project and a relative asset path are required' }, 400);
    }
    if (!canReadProject(c, sourceProjectId)) return c.notFound();
    const source = (await store.listProjectAssets(sourceProjectId))
      .find((item) => item.relativePath === relativePath);
    if (!source) return c.json({ error: 'Source asset not found' }, 404);
    const file = await store.resolveAssetAbsolutePath(sourceProjectId, relativePath);
    return jobs.run(c, { kind: 'asset-copy', projectId, message: '正在复制素材' }, async () => {
      const asset = await store.importAssetFile(projectId, file, {
        filename: source.name,
        kind: source.kind,
        category: source.category,
        role: source.role,
        mimeType: source.mimeType,
        width: source.width,
        height: source.height,
        durationSec: source.durationSec,
        model: source.model,
        prompt: source.prompt,
      });
      emitEvent({ type: 'assets:updated', projectId, payload: { asset } });
      return { asset };
    }, 201);
  });

  api.post('/projects/:id/assets', async (c) => {
    const projectId = c.req.param('id');
    const contentType = c.req.header('content-type') || '';

    let buffer: Buffer;
    let transcodeFailed = false;
    let filename = `upload-${Date.now()}.bin`;
    let kind: AssetKind | undefined;
    let category: AssetCategory | undefined;
    let role: AssetRole | undefined;
    let mimeType: string | undefined;
    let canvasId: string | undefined;
    let nodeId: string | undefined;

    if (mediaType(c.req.raw) === 'multipart/form-data') {
      const form = await c.req.formData();
      const fileEntry = form.get('file');
      if (!fileEntry || typeof fileEntry === 'string') {
        return c.json({ error: 'Missing file in multipart form data' }, 400);
      }
      filename = fileEntry.name || filename;
      mimeType = fileEntry.type || undefined;
      buffer = Buffer.from(await fileEntry.arrayBuffer());
      const cat = form.get('category');
      const rl = form.get('role');
      const kd = form.get('kind');
      const cid = form.get('canvasId');
      const nid = form.get('nodeId');
      if (typeof cat === 'string' && cat) category = cat as AssetCategory;
      if (typeof rl === 'string' && rl) role = rl as AssetRole;
      if (typeof kd === 'string' && kd) kind = kd as AssetKind;
      if (typeof cid === 'string' && cid) canvasId = cid;
      if (typeof nid === 'string' && nid) nodeId = nid;
      const transcodeField = form.get('transcodeToMp4');
      if (transcodeField === '1' || transcodeField === 'true') {
        const extension = /\.(webm|mp4|mov)$/i.exec(filename)?.[0].toLowerCase();
        if (extension || mimeType?.startsWith('video/')) {
          const mp4Buf = await ffmpegMedia.transcodeVideoBufferToMp4(buffer, extension, c.req.raw.signal);
          if (mp4Buf) {
            buffer = mp4Buf;
            filename = filename.replace(/\.(webm|mov)$/i, '.mp4');
            if (!filename.toLowerCase().endsWith('.mp4')) filename = `${filename}.mp4`;
            mimeType = 'video/mp4';
            kind = 'video';
          } else {
            transcodeFailed = true;
          }
        }
      }
    } else if (mediaType(c.req.raw) === 'application/json') {
      const body = (await c.req.json()) as {
        filename?: string;
        name?: string;
        dataBase64?: string;
        contentBase64?: string;
        base64?: string;
        kind?: AssetKind;
        category?: AssetCategory;
        role?: AssetRole;
        mimeType?: string;
        canvasId?: string;
        nodeId?: string;
      };
      filename = body.filename || body.name || filename;
      const b64Raw = body.dataBase64 || body.contentBase64 || body.base64 || '';
      if (!b64Raw) {
        return c.json({ error: 'Missing dataBase64 in JSON upload' }, 400);
      }
      const dataUriMatch = b64Raw.match(/^data:([^;]+);base64,(.+)$/);
      if (dataUriMatch) {
        mimeType = body.mimeType ?? dataUriMatch[1];
        buffer = Buffer.from(dataUriMatch[2], 'base64');
      } else {
        mimeType = body.mimeType;
        buffer = Buffer.from(b64Raw, 'base64');
      }
      kind = body.kind;
      category = body.category;
      role = body.role;
      canvasId = body.canvasId;
      nodeId = body.nodeId;
    } else {
      filename = c.req.query('filename') || filename;
      mimeType = contentType || undefined;
      buffer = Buffer.from(await c.req.arrayBuffer());
    }

    if (!buffer.length) {
      return c.json({ error: 'Uploaded file cannot be empty' }, 400);
    }
    if (buffer.length > 50 * 1024 * 1024) {
      return c.json({ error: 'Uploaded file exceeds 50 MB limit' }, 413);
    }

    return jobs.run(c, { kind: 'asset-upload', projectId, canvasId, nodeId, message: '正在保存素材' }, async ({ signal }) => {
      let asset = await store.saveAssetBuffer(projectId, {
        signal,
        buffer,
        filename,
        kind: kind ?? inferAssetKindFromFilename(filename),
        category,
        role,
        mimeType,
        canvasId,
        nodeId,
        source: 'uploaded',
      });

      const isSvg = filename.toLowerCase().endsWith('.svg') || mimeType?.toLowerCase().includes('svg');
      if ((asset.kind === 'video' || asset.kind === 'audio' || asset.kind === 'image') && !isSvg) {
        try {
          const absPath = await store.resolveAssetAbsolutePath(projectId, asset.relativePath);
          const probe = await ffmpegMedia.probeMedia(absPath, signal);
          if (probe.width > 0 || probe.height > 0 || probe.durationSec > 0) {
            asset = await store.registerExistingAsset(projectId, asset.relativePath, {
              ...asset,
              width: probe.width || asset.width,
              height: probe.height || asset.height,
              durationSec: probe.durationSec || asset.durationSec,
            });
          }
        } catch {
          // Optional media probe — never fail upload if ffprobe is unavailable or unsupported
        }
      }

      emitEvent({
        type: 'assets:updated',
        projectId,
        canvasId,
        payload: { asset },
      });

      return transcodeFailed ? { asset, transcodeFailed } : { asset };
    }, 201);
  });

  api.delete('/projects/:id/assets', async (c) => {
    const projectId = c.req.param('id');
    const relPath = c.req.query('path') || '';
    if (!relPath) {
      return c.json({ error: 'Query param "path" is required' }, 400);
    }
    await store.deleteAsset(projectId, relPath);
    emitEvent({
      type: 'assets:updated',
      projectId,
      payload: { deletedPath: relPath },
    });
    return c.json({ ok: true });
  });

  api.on(['GET', 'PUT'], '/projects/:id/assets/recovery', async c => {
    const projectId = c.req.param('id');
    const relativePath = c.req.query('path');
    const assetId = c.req.query('assetId');
    const candidate = c.req.method === 'PUT' ? c.req.raw.body : undefined;
    if (!relativePath || !assetId || candidate === null) return c.json({ error: 'Missing asset or file' }, 400);
    const status = await store.recoverAsset(projectId, relativePath, assetId, candidate);
    if (candidate && status === 'ready') emitEvent({ type: 'assets:updated', projectId, payload: {} });
    return c.json({ status }, 200, { 'Cache-Control': 'no-store' });
  });

  api.get('/projects/:id/assets/captions.vtt', c => reviewCaptions(store, c.req.param('id'), c.req.raw));

  api.get('/projects/:id/assets/thumb', c => assetThumbnail(store, c.req.param('id'), c.req.raw));

  api.get('/projects/:id/assets/file', async (c) => {
    const projectId = c.req.param('id');
    const relPath = c.req.query('path') || '';
    if (!relPath) {
      return c.json({ error: 'Query param "path" is required' }, 400);
    }

    let absPath: string;
    try {
      absPath = await store.resolveAssetAbsolutePath(projectId, relPath);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Forbidden path' }, 403);
    }

    if (!existsSync(absPath)) {
      return c.json({ error: 'Asset file not found' }, 404);
    }

    const info = await stat(absPath);
    if (!info.isFile()) {
      return c.json({ error: 'Not a regular file' }, 404);
    }

    const validator = fileValidator(c.req.raw, info, 'private, no-cache');
    if (validator.response) return validator.response;
    const fileSize = info.size;
    const contentType = mimeTypeFromFilename(absPath);
    const rangeHeader = c.req.header('range');

    if (c.req.method === 'GET' && validator.rangeAllowed && rangeHeader?.startsWith('bytes=')) {
      const [startRaw, endRaw] = rangeHeader.replace('bytes=', '').split('-');
      let start = startRaw ? Number.parseInt(startRaw, 10) : 0;
      let end = endRaw ? Number.parseInt(endRaw, 10) : fileSize - 1;

      if (Number.isNaN(start) && !Number.isNaN(end)) {
        // suffix-byte-range-spec: bytes=-500
        start = Math.max(0, fileSize - end);
        end = fileSize - 1;
      }
      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= fileSize ||
        end < start
      ) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` },
        });
      }
      end = Math.min(end, fileSize - 1);
      const chunkSize = end - start + 1;
      const webStream = Readable.toWeb(createReadStream(absPath, { start, end }), { strategy: { highWaterMark: 2 } }) as ReadableStream;
      return new Response(webStream, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(chunkSize),
          'Accept-Ranges': 'bytes',
          ...validator.headers,
        },
      });
    }

    // Hono dispatches HEAD to this GET handler. Do not open an unread media stream.
    const webStream = c.req.method === 'HEAD'
      ? null
      : Readable.toWeb(createReadStream(absPath), { strategy: { highWaterMark: 2 } }) as ReadableStream;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(fileSize),
        'Accept-Ranges': 'bytes',
        ...validator.headers,
      },
    });
  });

  api.get('/projects/:id/media/probe', async (c) => {
    const projectId = c.req.param('id');
    const relPath = c.req.query('path')?.trim() || '';
    if (!relPath) {
      return c.json({ error: 'Query param "path" is required' }, 400);
    }

    let absPath: string;
    try {
      absPath = await store.resolveAssetAbsolutePath(projectId, relPath);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Forbidden path' },
        403,
      );
    }

    if (!existsSync(absPath)) {
      return c.json({ error: 'Asset file not found' }, 404);
    }

    try {
      const probe = await ffmpegMedia.probeMedia(absPath);
      return c.json({
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        hasAudio: probe.hasAudio,
        hasVideo: probe.hasVideo,
        ...(probe.fps !== undefined ? { fps: probe.fps } : {}),
      });
    } catch {
      const ext = path.extname(absPath).toLowerCase();
      const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.svg'].includes(ext);
      const isAudio = ['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac'].includes(ext);
      const indexed = await store
        .listProjectAssets(projectId)
        .then((items) => items.find((item) => item.relativePath === relPath))
        .catch(() => undefined);
      return c.json({
        durationSec: indexed?.durationSec ?? 0,
        width: indexed?.width ?? 0,
        height: indexed?.height ?? 0,
        hasAudio: isAudio,
        hasVideo: isImage || indexed?.kind === 'video' || indexed?.kind === 'image',
      });
    }
  });

  // ==================== WORKFLOWS, STITCHING & JOBS ====================

  function accountCheck(expected?: string) {
    if (!expected) return;
    return async () => {
      if (expected !== ((await providers.getAccountStatus()).accountScope ?? 'local')) {
        throw new Error('账号或工作区已切换，已停止后续提交。请确认账号后继续。');
      }
    };
  }

  api.on('POST', [
    '/projects/:id/agent/sessions', '/projects/:id/agent/sessions/:sid/turn', '/projects/:id/agent/sessions/:sid/messages',
  ], async (c, next) => {
    const expected = c.req.header('X-OpenTV-Account-Scope');
    if (expected) {
      const accountChanged = () =>
        c.json({ code: 'account_changed', error: 'OpenDesign account changed. Check the account before running again.' }, 409);
      try {
        if (expected !== ((await providers.getAccountStatus()).accountScope ?? 'local')) {
          return accountChanged();
        }
      } catch (err) {
        if (err instanceof MissingProviderCredentialsError) return accountChanged();
        throw err;
      }
    }
    await next();
  });

  api.on('POST', ['/projects/:id/canvases/:cid/nodes/:nid/run', '/projects/:id/canvases/:cid/run'], async (c, next) => {
    const expected = c.req.header('X-OpenTV-Account-Scope');
    // Bind before HttpJobs queues the callback, including clients without a scope header.
    try {
      await providers.withWorkflowAccount(expected, next);
    } catch (err) {
      if (err instanceof MissingProviderCredentialsError) {
        return c.json({ code: 'account_changed', error: 'OpenDesign account changed. Check the account before running again.' }, 409);
      }
      throw err;
    }
  });

  api.post('/projects/:id/video-orders/:orderId/recover', async c => {
    const result = await executor.recoverVideoOrder(c.req.param('id'), c.req.param('orderId'));
    return assetResponse(c, result);
  });

  async function checkRun(c: Context, projectId: string, canvasId: string, scope: ReturnType<typeof parseWorkflowScope>, revision: unknown) {
    if (!revision || typeof revision !== 'string') throw new NodeValidationError('Check the canvas revision again.');
    const { models, warnings } = await providers.listModelsWithWarnings({ refresh: true });
    const canvas = await store.getCanvas(projectId, canvasId);
    if (warnings.some(w => w.code === 'media_catalog_failed') && canvas.nodes.some(n =>
      ('all' in scope || scope.nodeIds.includes(n.id)) &&
      (n.data.model?.startsWith('opendesign:') || n.data.providerId === 'opendesign-account'))) {
      throw new NodeValidationError('模型列表加载失败，请重新检查。 Refresh the model list and try again.');
    }
    const review = await reviewRun(store, projectId, canvasId, scope, revision, models, id => canReadProject(c, id));
    return { review, models };
  }

  async function checkedSelection(c: Context, projectId: string, canvasId: string, scope: ReturnType<typeof parseWorkflowScope>,
    revision: unknown, confirmation: RunConfirmation) {
    const { review, models } = await checkRun(c, projectId, canvasId, scope, revision);
    const canvas = await store.getCanvas(projectId, canvasId);
    if (canvas.revision !== revision) throw new NodeValidationError('The canvas changed. Review it again.');
    return confirmRun(review, confirmation, canvas, models, await store.getProject(projectId));
  }

  api.post('/projects/:id/canvases/:cid/run-review', async c => {
    const body = await c.req.json<{ expectedRevision?: string; nodeIds?: string[]; all?: true }>();
    let scope;
    try { scope = parseWorkflowScope(body); }
    catch { return c.json({ error: 'Invalid run scope' }, 400); }
    const { review } = await checkRun(c, c.req.param('id'), c.req.param('cid'), scope, body.expectedRevision);
    return c.json(review);
  });

  api.post('/projects/:id/canvases/:cid/nodes/:nid/run', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const nodeId = c.req.param('nid');
    const rawBody = (await c.req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const bodyIdempotencyKey =
      typeof rawBody.idempotencyKey === 'string' ? rawBody.idempotencyKey.trim() : undefined;
    const headerIdempotencyKey = c.req.header('idempotency-key')?.trim() || undefined;
    const idempotencyKey = headerIdempotencyKey || bodyIdempotencyKey || undefined;
    const { idempotencyKey: _ignoredKey, expectedRevision, expectedVideoSpecs, confirmation, confirmedVideoOrderId, ...overrides } = rawBody;
    if (confirmation !== undefined) {
      if (Object.keys(overrides).length) throw new NodeValidationError('Review overrides separately.');
      const checked = await checkedSelection(c, projectId, canvasId, { nodeIds: [nodeId] }, expectedRevision, confirmation as RunConfirmation);
      Object.assign(overrides, checked.overrides.get(nodeId));
    }
    if (expectedRevision !== undefined && typeof expectedRevision !== 'string') {
      return c.json({ error: 'Invalid expectedRevision' }, 400);
    }
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'node', projectId, canvasId, nodeId, cancellable: true }, async ({ jobId, signal }) => {
      return executor.runNode(projectId, canvasId, nodeId, {
        canAccessProject: id => canReadProject(c, id),
        checkAccount: accountCheck(c.req.header('X-OpenTV-Account-Scope')),
        jobId,
        idempotencyKey,
        expectedRevision,
        expectedVideoSpecs: expectedVideoSpecs as ExpectedVideoSpecs | undefined,
        confirmedVideoOrderId: typeof confirmedVideoOrderId === 'string' ? confirmedVideoOrderId : undefined,
        overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
        signal,
        tracking: {
          ctx,
          caller: 'ui',
          runScope: 'single_node',
        },
      });
    });
  });

  api.post('/projects/:id/canvases/:cid/nodes/:nid/takes/:index', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const nodeId = c.req.param('nid');
    const index = Number.parseInt(c.req.param('index'), 10);
    if (!Number.isFinite(index)) {
      return c.json({ error: 'Invalid take index' }, 400);
    }
    const { expectedRevision, selectionSeq } = await c.req
      .json<{ expectedRevision?: string; selectionSeq?: number }>()
      .catch(() => ({ expectedRevision: undefined, selectionSeq: undefined }));
    if (expectedRevision !== undefined && typeof expectedRevision !== 'string') {
      return c.json({ error: 'Invalid expectedRevision' }, 400);
    }
    if (selectionSeq !== undefined && (typeof selectionSeq !== 'number' || !Number.isFinite(selectionSeq))) {
      return c.json({ error: 'Invalid selectionSeq' }, 400);
    }
    const result = await executor.selectNodeTake(
      projectId,
      canvasId,
      nodeId,
      index,
      expectedRevision,
      selectionSeq,
      id => canReadProject(c, id),
    );
    return c.json(result);
  });

  api.post('/projects/:id/canvases/:cid/run', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const body = (await c.req.json().catch(() => ({}))) as {
      idempotencyKey?: string;
      confirmation?: RunConfirmation;
      nodeIds?: string[];
      all?: boolean;
      expectedRevision?: string;
      expectedVideoSpecs?: ExpectedVideoSpecs;
      concurrency?: number;
      stopOnError?: boolean;
    };
    let scope;
    try {
      scope = parseWorkflowScope(body);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
    if (body.expectedRevision !== undefined && typeof body.expectedRevision !== 'string') {
      return c.json({ error: 'Invalid expectedRevision' }, 400);
    }
    const checked = body.confirmation !== undefined
      ? await checkedSelection(c, projectId, canvasId, scope, body.expectedRevision, body.confirmation)
      : undefined;
    const idempotencyKey =
      c.req.header('idempotency-key')?.trim() || body.idempotencyKey?.trim() || undefined;
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'workflow', projectId, canvasId, cancellable: true }, async ({ jobId, signal }) => {
      return executor.runWorkflow(projectId, canvasId, {
        canAccessProject: id => canReadProject(c, id),
        checkAccount: accountCheck(c.req.header('X-OpenTV-Account-Scope')),
        jobId,
        idempotencyKey,
        ...(checked ? { nodeIds: checked.nodeIds, reviewedOverrides: checked.overrides } : scope),
        expectedRevision: body.expectedRevision,
        expectedVideoSpecs: body.expectedVideoSpecs,
        concurrency: body.concurrency,
        stopOnError: checked ? true : body.stopOnError,
        signal,
        tracking: {
          ctx,
          caller: 'ui',
        },
      });
    });
  });

  api.post('/projects/:id/canvases/:cid/stitch', async (c) => {
    const projectId = c.req.param('id');
    const canvasId = c.req.param('cid');
    const body = (await c.req.json().catch(() => ({}))) as {
      nodeId?: string;
      clipPaths?: string[];
      audioPaths?: string[];
      aspectRatio?: AspectRatio;
      outputName?: string;
      downloadName?: string;
      subtitlesSrt?: string;
      subtitles?: SubtitleCue[];
      generateSrt?: boolean;
      burnSubtitles?: boolean;
      timeline?: EditorTimelineState;
      keepClipAudio?: boolean;
      resolution?: '720p' | '1080p';
      fps?: number;
    };

    const stitchCtx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'stitch', projectId, canvasId, exportOptions: body, nodeId: body.nodeId, cancellable: true, message: '正在准备合成' }, async ({ jobId: submittedId, signal, progress }) => {
      const stitchStartedMs = Date.now();
      const finishExport = tracker.startExport({ workId: projectId, exportKind: 'video_stitch', ctx: stitchCtx });
      let stitchTracked = false;
      const absClips: StitchClipInput[] = [];
      const sourceProbes = new Map<string, MediaProbeResult>();
      let resolvedSrt = body.subtitlesSrt;
      try {
      const project = await store.getProject(projectId);
      let canvas = await store.getCanvas(projectId, canvasId);

      const timeline = body.timeline;
      let absAudios: StitchAudioInput[] = [];
      let editorSettings: ReturnType<typeof editorRenderSettings> | undefined;
      const useEditorCaptions = body.burnSubtitles !== false && timeline?.burnSubtitles !== false;
      let subtitleCues: SubtitleCue[] | undefined = body.subtitles;
      let storyboardShots: Parameters<typeof buildEditorSrt>[0] = [];

      if (timeline) {
        const videoTimelineClips = [...timeline.clips]
          .filter((cl) => cl.track === 'video')
          .sort((a, b) => a.startSec - b.startSec);

        if (videoTimelineClips.length === 0) {
          const error = '没有可合并的视频或画面片段，请先添加片段到时间线。';
          if (submittedId) throw new Error(error);
          finishExport({ outcome: 'failure', error, clipCount: 0 });
          return Response.json({ error }, { status: 400 });
        }

        const resolveClipPath = (clip: EditorTimelineClip) => {
          const owner = clip.sourceProjectId || projectId;
          if (!canReadProject(c, owner)) throw new Error('Asset not found');
          return store.resolveAssetAbsolutePath(owner, clip.assetPath);
        };

        for (const cl of videoTimelineClips) {
          const abs = await resolveClipPath(cl);
          absClips.push({
            path: abs,
            trimStartSec: cl.trimStartSec,
            trimEndSec: cl.trimEndSec,
            durationSec: cl.durationSec,
            speed: cl.speed,
            volume: cl.volume,
            muted: cl.muted,
            brightness: cl.brightness,
            contrast: cl.contrast,
            saturation: cl.saturation,
            filterPreset: cl.filterPreset,
            transitionIn: cl.transitionIn,
            transitionDurationSec: cl.transitionDurationSec,
          });
        }

        for (const cl of timeline.clips) {
          if (cl.track === 'video' || cl.muted) continue;
          const abs = await resolveClipPath(cl);
          const role: 'voiceover' | 'bgm' | 'sfx' =
            cl.track === 'audio-bgm' ? 'bgm' : cl.track === 'audio-sfx' ? 'sfx' : 'voiceover';
          absAudios.push({
            path: abs,
            role,
            startSec: cl.startSec,
            trimStartSec: cl.trimStartSec,
            durationSec: cl.durationSec,
            volume: cl.volume ?? (role === 'bgm' ? 0.25 : 1.0),
          });
        }

        if (useEditorCaptions && timeline.subtitles?.length) {
          subtitleCues = timeline.subtitles.map((s) => ({
            ...s,
            style: s.style ?? timeline.defaultSubtitleStyle ?? 'classic',
          }));
          resolvedSrt = buildSrtFromCues(subtitleCues);
        }
      } else if (body.nodeId && canvas.nodes.some((n) => n.id === body.nodeId && n.type === 'editor')) {
        if (Array.isArray(body.clipPaths) && body.clipPaths.length === 0) {
          const error = '没有已连接的视频或画面片段，请先连接素材节点到剪辑器。';
          if (submittedId) throw new NodeValidationError(error, 'editor_missing_media');
          finishExport({ outcome: 'failure', error, clipCount: 0 });
          return Response.json({ error }, { status: 400 });
        }
        const resolved = await executor.resolveEditorStitchInputs(
          project, canvas, body.nodeId, signal, id => canReadProject(c, id),
        );
        editorSettings = editorRenderSettings(resolved.editorNode.data, project.aspectRatio);
        absClips.push(...resolved.clips);
        const explicitEmptyAudio = Array.isArray(body.audioPaths) && body.audioPaths.length === 0;
        absAudios = explicitEmptyAudio ? [] : resolved.audioTracks;
        // Explicit subtitle inputs (including an empty list) replace automatic editor captions.
        if (useEditorCaptions && body.generateSrt !== false
          && resolvedSrt === undefined && subtitleCues === undefined && resolved.shots.length) {
          resolvedSrt = await buildEditorSrt(resolved.shots, absClips, signal, sourceProbes);
        }
      } else {
        const hasExplicitClips = Array.isArray(body.clipPaths);
        const clipRelPaths: string[] = hasExplicitClips
          ? body.clipPaths!
          : [...canvas.nodes]
              .filter((n) => n.type === 'video' && n.data.outputAssets?.length)
              .sort((a, b) =>
                Math.abs(a.position.y - b.position.y) > 20
                  ? a.position.y - b.position.y
                  : a.position.x - b.position.x,
              )
              .flatMap((n) => n.data.outputAssets!.map((a) => a.relativePath));

        if (!hasExplicitClips && clipRelPaths.length === 0) {
          // Fall back to generated image frames only when caller omitted clipPaths
          for (const n of [...canvas.nodes].sort((a, b) =>
            Math.abs(a.position.y - b.position.y) > 20
              ? a.position.y - b.position.y
              : a.position.x - b.position.x,
          )) {
            if (n.type === 'image' && n.data.outputAssets?.length) {
              clipRelPaths.push(n.data.outputAssets[0].relativePath);
            }
          }
        }

        if (clipRelPaths.length === 0) {
          const error = hasExplicitClips
            ? '没有已连接的视频或画面片段，请先连接素材节点后再合成。'
            : '没有可合并的视频或画面片段，请先生成镜头。';
          if (submittedId) throw new Error(error);
          finishExport({ outcome: 'failure', error, clipCount: 0 });
          return Response.json({ error }, { status: 400 });
        }

        const audioNodeByPath = new Map<string, { node: CanvasNode; asset: AssetRef }>();
        for (const n of canvas.nodes) {
          if (n.type !== 'audio') continue;
          for (const a of [...(n.data.outputAssets ?? []), ...(n.data.inputAssets ?? [])]) {
            if (a.kind === 'audio' && a.relativePath && !audioNodeByPath.has(a.relativePath)) {
              audioNodeByPath.set(a.relativePath, { node: n, asset: a });
            }
          }
        }
        const videoNodeByPath = new Map<string, string>();
        for (const n of canvas.nodes) {
          if (n.type !== 'video' && n.type !== 'editor') continue;
          for (const a of [...(n.data.outputAssets ?? []), ...(n.data.inputAssets ?? [])]) {
            if (a.kind === 'video' && a.relativePath && !videoNodeByPath.has(a.relativePath)) {
              videoNodeByPath.set(a.relativePath, n.id);
            }
          }
        }
        const videoNodeIdToClipIndex = new Map<string, number>();
        clipRelPaths.forEach((rel, idx) => {
          const vid = videoNodeByPath.get(rel);
          if (vid && !videoNodeIdToClipIndex.has(vid)) {
            videoNodeIdToClipIndex.set(vid, idx);
          }
        });
        const allCanvasShots = canvas.nodes.flatMap((n) => n.data.scriptShots ?? []);
        if (!body.nodeId && (body.generateSrt || body.burnSubtitles) && allCanvasShots.length) {
          // Match bound shots in export order. Keep silent slots so later cues start on their clip.
          const bound = new Map(allCanvasShots.filter(shot => shot.videoNodeId).map(shot => [shot.videoNodeId, shot]));
          storyboardShots = clipRelPaths.map((rel, index) => {
            const shot = bound.get(videoNodeByPath.get(rel));
            const positional = allCanvasShots[index];
            return shot ?? (positional && !positional.videoNodeId ? positional : {});
          });
        }
        const audioNodeIdToClipIndex = new Map<string, number>();
        for (let sIdx = 0; sIdx < allCanvasShots.length; sIdx++) {
          const shot = allCanvasShots[sIdx];
          if (!shot.audioNodeId) continue;
          if (shot.videoNodeId && videoNodeIdToClipIndex.has(shot.videoNodeId)) {
            audioNodeIdToClipIndex.set(shot.audioNodeId, videoNodeIdToClipIndex.get(shot.videoNodeId)!);
          } else if (sIdx < clipRelPaths.length) {
            audioNodeIdToClipIndex.set(shot.audioNodeId, sIdx);
          }
        }

        const inferAudioRole = (node?: CanvasNode, asset?: AssetRef): 'voiceover' | 'bgm' | 'sfx' => {
          if (node?.data.audioTrackKind) return node.data.audioTrackKind;
          if (asset?.role === 'bgm' || node?.data.mode === 'text-to-music') return 'bgm';
          if (asset?.role === 'sfx' || node?.data.mode === 'text-to-sfx') return 'sfx';
          return 'voiceover';
        };

        const hasExplicitAudios = Array.isArray(body.audioPaths);
        const audioRelPaths: Array<{
          path: string;
          role: 'voiceover' | 'bgm' | 'sfx';
          clipIndex?: number;
        }> = hasExplicitAudios
          ? body.audioPaths!.map((p) => {
              const matched = audioNodeByPath.get(p);
              const role = inferAudioRole(matched?.node, matched?.asset);
              const clipIndex = matched ? audioNodeIdToClipIndex.get(matched.node.id) : undefined;
              return { path: p, role, ...(clipIndex !== undefined ? { clipIndex } : {}) };
            })
          : [...canvas.nodes]
              .filter((n) => n.type === 'audio' && n.data.outputAssets?.length)
              .sort((a, b) =>
                Math.abs(a.position.y - b.position.y) > 20
                  ? a.position.y - b.position.y
                  : a.position.x - b.position.x,
              )
              .flatMap((n) =>
                n.data.outputAssets!.map((a) => {
                  const role = inferAudioRole(n, a);
                  const clipIndex = audioNodeIdToClipIndex.get(n.id);
                  return {
                    path: a.relativePath,
                    role,
                    ...(clipIndex !== undefined ? { clipIndex } : {}),
                  };
                }),
              );

        // The legacy path-list API has no source ID. Only standalone callers
        // can supply absolute paths outside the current project's assets.
        for (const rel of clipRelPaths) {
          const abs = !options.canAccessProject && path.isAbsolute(rel)
            ? rel
            : await store.resolveAssetAbsolutePath(projectId, rel);
          absClips.push({ path: abs });
        }

        const rawAudios: Array<{
          path: string;
          role?: 'voiceover' | 'bgm' | 'sfx';
          clipIndex?: number;
          volume?: number;
        }> = [];
        for (const entry of audioRelPaths) {
          const abs = !options.canAccessProject && path.isAbsolute(entry.path)
            ? entry.path
            : await store.resolveAssetAbsolutePath(projectId, entry.path);
          rawAudios.push({
            path: abs,
            role: entry.role,
            ...(entry.clipIndex !== undefined ? { clipIndex: entry.clipIndex } : {}),
            volume: entry.role === 'bgm' ? 0.25 : 1.0,
          });
        }
        signal?.throwIfAborted();
        absAudios = await ffmpegMedia.alignSequentialAudioTracks(
          absClips,
          rawAudios,
          signal,
        );
      }

      signal?.throwIfAborted();
      const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.avif']);
      await assertValidMediaInputs(
        [
          ...absClips.map((clip) => ({
            absPath: clip.path,
            kind: (imageExts.has(path.extname(clip.path).toLowerCase()) ? 'image' : 'video') as MediaInputKind,
            label: path.basename(clip.path),
            relativePath: path.relative(project.rootDir, clip.path) || path.basename(clip.path),
          })),
          ...absAudios.map((track) => ({
            absPath: track.path,
            kind: 'audio' as const,
            label: path.basename(track.path),
            relativePath: path.relative(project.rootDir, track.path) || path.basename(track.path),
          })),
        ],
        { signal },
      );

      const effectiveAspectRatio = timeline?.aspectRatio ?? body.aspectRatio ?? editorSettings?.aspectRatio ?? project.aspectRatio;
      const effectiveResolution = timeline?.resolution ?? body.resolution;
      const dims = timeline || effectiveResolution
        ? editorDimensions(effectiveAspectRatio, effectiveResolution ?? '720p')
        : editorSettings && effectiveAspectRatio === editorSettings.aspectRatio
          ? editorSettings
          : dimensionsForAspectRatio(effectiveAspectRatio);
      const effectiveFps = timeline?.fps ?? body.fps ?? editorSettings?.fps ?? 24;
      const effectiveKeepClipAudio = timeline?.keepClipAudio ?? body.keepClipAudio ?? true;

      const outName = body.outputName?.trim()
        ? body.outputName.trim().endsWith('.mp4')
          ? body.outputName.trim()
          : `${body.outputName.trim()}.mp4`
        : `final-${Date.now()}-${randomUUID()}.mp4`;
      const relativePath = `assets/videos/${outName}`;
      const absOutputPath = path.join(project.rootDir, relativePath);
      // Shutdown cleanup must never remove a pre-existing named export.
      const inVideoDir = path.dirname(absOutputPath) === path.join(project.rootDir, 'assets/videos');
      const sidecarPath = absOutputPath.replace(/\.mp4$/i, '.srt');
      const newVideo = inVideoDir && !existsSync(absOutputPath);
      const newSidecar = inVideoDir && !existsSync(sidecarPath);

      if (!resolvedSrt && subtitleCues?.length) {
        resolvedSrt = buildSrtFromCues(subtitleCues);
      }
      if (!resolvedSrt && storyboardShots.length) {
        resolvedSrt = await buildEditorSrt(storyboardShots, absClips, signal, sourceProbes);
      }

      const jobId = submittedId ?? `stitch-${randomUUID()}`;
      const startedAt = new Date().toISOString();
      const stitchJob = {
        id: jobId, projectId, canvasId, nodeId: body.nodeId, kind: 'stitch' as const,
        cancellable: false, startedAt,
      };
      if (!submittedId) {
        const job = { ...stitchJob, status: 'running', progress: 30, message: '正在合成视频…' };
        emitEvent({ type: 'job:progress', projectId, canvasId, nodeId: body.nodeId, jobId, payload: { job } });
      }

      let stitched;
      try {
        stitched = await ffmpegMedia.stitchClips({
          signal,
          onProgress: percent => progress(percent, '正在合成视频…', percent < 95),
          clips: absClips,
          sourceProbes,
          audioTracks: absAudios,
          outputPath: absOutputPath,
          width: dims.width,
          height: dims.height,
          fps: effectiveFps,
          keepClipAudio: effectiveKeepClipAudio,
          subtitlesSrt: timeline && useEditorCaptions && timeline.subtitles?.length ? undefined : resolvedSrt,
          burnSubtitles: body.burnSubtitles,
          subtitles: subtitleCues,
        });
        if (signal.aborted) {
          if (newVideo && stitched.outputPath === absOutputPath) await rm(absOutputPath, { force: true });
          if (newSidecar && stitched.srtPath === sidecarPath) await rm(sidecarPath, { force: true });
          signal.throwIfAborted();
        }
      } catch (error) {
        stitchTracked = true;
        finishExport({ outcome: signal.aborted ? 'cancelled' : 'failure', clipCount: absClips.length, hasSubtitles: Boolean(resolvedSrt || body.subtitles?.length), error });
        throw error;
      }

      if (stitched.srtPath) {
        const srtRel = path
          .relative(project.rootDir, stitched.srtPath)
          .split(path.sep)
          .join('/');
        await store
          .registerExistingAsset(projectId, srtRel, {
            kind: 'script',
            category: 'script',
            name: path.basename(stitched.srtPath),
            canvasId,
            nodeId: body.nodeId,
            source: 'generated',
          })
          .catch(() => undefined);
      }

      const asset = await store.registerExistingAsset(projectId, relativePath, {
        kind: 'video',
        category: 'final',
        role: 'final',
        name: outName,
        width: stitched.width,
        height: stitched.height,
        durationSec: stitched.durationSec,
        canvasId,
        nodeId: body.nodeId,
        source: 'generated',
      });

      if (body.nodeId) {
        const assetRef: AssetRef = {
          id: asset.id,
          relativePath: asset.relativePath,
          kind: 'video',
          category: 'final',
          role: 'final',
          mimeType: 'video/mp4',
          name: asset.name,
          width: asset.width,
          height: asset.height,
          durationSec: asset.durationSec,
          sizeBytes: asset.sizeBytes,
          createdAt: asset.createdAt,
        };
        const editorNodeId = body.nodeId;
        const durationMs = Date.now() - stitchStartedMs;
        const mutatedNode = await store.mutateCanvas<CanvasNode | null>(projectId, canvasId, (latest) => {
          const idx = latest.nodes.findIndex((n) => n.id === editorNodeId);
          if (idx < 0) return { patch: {}, meta: null };
          const existing = latest.nodes[idx];
          const newTake = {
            id: `take-${randomUUID().slice(0, 6)}`,
            createdAt: new Date().toISOString(),
            aspectRatio: effectiveAspectRatio,
            ...(effectiveResolution ?? existing.data.resolution
              ? { resolution: effectiveResolution ?? existing.data.resolution }
              : {}),
            prompt: '',
            costUsd: 0,
            durationMs,
            outputAssets: [assetRef],
          };
          const nextTakes = [...(existing.data.takeHistory ?? []), newTake];
          const nextNode: CanvasNode = {
            ...existing,
            data: {
              ...existing.data,
              status: 'completed',
              outputAssets: [assetRef],
              takeHistory: nextTakes,
              activeTakeIndex: nextTakes.length - 1,
              lastDurationMs: durationMs,
              errorMessage: undefined,
              stale: false,
              staleReason: undefined,
              staleSince: undefined,
            },
          };
          const nodes = [...latest.nodes];
          nodes[idx] = nextNode;
          return { patch: { nodes }, meta: nextNode };
        });
        canvas = mutatedNode.canvas;
        if (mutatedNode.meta) {
          emitEvent({
            type: 'node:updated',
            projectId,
            canvasId,
            nodeId: editorNodeId,
            payload: { node: mutatedNode.meta },
          });
        }
        const staleReason = `上游「${mutatedNode.meta?.data.label || mutatedNode.meta?.type || '剪辑器'}」已重新合成`;
        const stalePreview = markDownstreamStale(
          canvas.nodes,
          canvas.edges,
          [editorNodeId],
          staleReason,
        );
        if (stalePreview.staleIds.length > 0) {
          const mutated = await store.mutateCanvas(projectId, canvasId, (latest) => {
            const marked = markDownstreamStale(
              latest.nodes,
              latest.edges,
              [editorNodeId],
              staleReason,
            );
            return {
              patch: marked.staleIds.length > 0 ? { nodes: marked.nodes } : {},
              meta: marked.staleIds,
            };
          });
          canvas = mutated.canvas;
          for (const sid of mutated.meta) {
            const sn = canvas.nodes.find((n) => n.id === sid);
            if (sn) {
              emitEvent({
                type: 'node:updated',
                projectId,
                canvasId,
                nodeId: sid,
                payload: { node: sn },
              });
            }
          }
        }
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId,
          payload: { canvas },
        });
      }

      emitEvent({
        type: 'assets:updated',
        projectId,
        canvasId,
        payload: { asset },
      });

      const completedJob = {
        ...stitchJob, status: 'completed' as const, progress: 100, message: '成片导出完成',
        finishedAt: new Date().toISOString(),
      };
      if (!submittedId) {
        emitEvent({ type: 'job:progress', projectId, canvasId, nodeId: body.nodeId, jobId, payload: { job: completedJob } });
      }

      stitchTracked = true;
      finishExport({ outcome: 'success', clipCount: absClips.length, hasSubtitles: Boolean(resolvedSrt || body.subtitles?.length) });

      return { job: completedJob, asset, canvas, downloadName: body.downloadName };
      } catch (error) {
        if (!stitchTracked) {
          finishExport({ outcome: signal.aborted ? 'cancelled' : 'failure', clipCount: absClips.length, hasSubtitles: Boolean(resolvedSrt || body.subtitles?.length), error });
        }
        throw error;
      }
    });
  });

  api.get('/jobs', (c) => {
    const projectId = c.req.query('projectId');
    if (!projectId || !allowed(c, projectId)) return c.notFound();
    const visible = executor.listJobs(projectId).filter(job => job.kind !== 'import' && job.kind !== 'template-project');
    return c.json({ jobs: visible }, 200, { 'Cache-Control': 'no-store' });
  });

  const scopedJob = (c: Context, id: string) => {
    const job = executor.getJob(id);
    if (!job || job.projectId !== c.req.query('projectId')) return;
    // Imports use a random, unlisted scope returned only to the submitting client.
    if (job.kind === 'import' || job.kind === 'template-project' || allowed(c, job.projectId)) return job;
  };

  api.get('/jobs/:jid', (c) => {
    const job = scopedJob(c, c.req.param('jid'));
    if (!job) return c.notFound();
    c.header('Cache-Control', 'no-store');
    return assetResponse(c, { job, result: jobs.result(job, basePath(c)) });
  });

  api.get('/jobs/:jid/download', (c) => {
    const job = scopedJob(c, c.req.param('jid'));
    return job ? jobs.download(job, c.req.raw) : c.notFound();
  });

  api.post('/jobs/:jid/cancel', (c) => {
    const job = scopedJob(c, c.req.param('jid'));
    if (!job) return c.notFound();
    const ok = executor.cancelJob(job.id);
    return c.json({ ok, job: executor.getJob(job.id) });
  });

  // ==================== TEMPLATES & USAGE ANALYTICS ====================

  api.get('/templates', async (c) => {
    const category =
      (c.req.query('category') as WorkflowTemplate['category'] | undefined) ||
      undefined;
    const locale = c.req.query('locale') || undefined;
    const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
    const { templates, syncError } = await templateStore.captureListTemplatesSync(() =>
      templateStore.listTemplates(category, { locale, refresh }),
    );
    if (syncError) failure('template_sync')(syncError);
    return c.json(
      refresh && syncError ? { templates, syncError } : { templates },
      200,
      refresh ? { 'Cache-Control': 'no-store' } : undefined,
    );
  });

  api.get('/templates/status', async (c) => {
    const status = await templateStore.getCatalogStatus();
    return c.json(status);
  });

  api.post('/templates/refresh', async (c) => {
    const status = await templateStore.refreshCatalog();
    if (status.lastError) failure('template_sync')(status.lastError);
    return c.json(status);
  });

  api.post('/templates', async (c) => {
    const body = (await c.req.json()) as {
      id?: string;
      name: string;
      description?: string;
      category?: WorkflowTemplate['category'];
      aspectRatio?: AspectRatio;
      tags?: string[];
      nodes: CanvasDocument['nodes'];
      edges: CanvasDocument['edges'];
    };
    const template = await templateStore.saveTemplate(body);
    return c.json({ template }, 201);
  });

  api.delete('/templates/:id', async (c) => {
    const ok = await templateStore.deleteTemplate(c.req.param('id'));
    return c.json({ ok });
  });

  api.post('/projects/from-template', async (c) => {
    const body = (await c.req.json()) as {
      templateId: string;
      name?: string;
      locale?: string;
    };
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'template-project', message: '正在载入模板', cancellable: true }, async ({ signal, progress }) => {
      const result = await store.withProjectCreation(() => templateStore.instantiateProject(
        store,
        body.templateId,
        {
          name: body.name, locale: body.locale, providers, signal,
          onPersist: () => progress(70, '正在保存模板', false),
        },
      ));
      if (options.enableWatcher !== false) {
        watcher.watchProject(result.project);
      }
      emitEvent({
        type: 'project:updated',
        projectId: result.project.id,
        payload: { project: result.project },
      });
      tracker.trackWorkCreated({
        workId: result.project.id,
        source: 'template',
        kind: result.project.kind,
        templateId: result.template.id,
        isOfficialTemplate: result.template.source !== 'custom',
        aspectRatio: result.project.aspectRatio,
        caller: 'ui',
        ctx,
      });
      return result;
    }, 201);
  });

  api.post('/projects/:id/canvases/from-template', async (c) => {
    const projectId = c.req.param('id');
    const body = (await c.req.json()) as {
      templateId: string;
      name?: string;
      locale?: string;
    };
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'template-canvas', projectId, message: '正在载入模板', cancellable: true }, async ({ signal, progress }) => {
      const result = await templateStore.instantiateCanvas(
        store,
        projectId,
        body.templateId,
        {
          name: body.name, locale: body.locale, providers, signal,
          onPersist: () => progress(70, '正在保存模板', false),
        },
      );
      const project = await store.getProject(projectId);
      emitEvent({
        type: 'project:updated',
        projectId,
        payload: { project },
      });
      emitEvent({
        type: 'canvas:updated',
        projectId,
        canvasId: result.canvas.id,
        payload: { canvas: result.canvas },
      });
      tracker.trackWorkCreated({
        workId: projectId,
        source: 'template',
        kind: project.kind,
        templateId: result.template.id,
        isOfficialTemplate: result.template.source !== 'custom',
        aspectRatio: project.aspectRatio,
        caller: 'ui',
        ctx,
      });
      return result;
    }, 201);
  });

  api.get('/analytics/usage', async (c) => {
    const summary = await computeUsageAnalytics(store);
    return c.json({ summary });
  });

  // ==================== MATERIALS ====================

  api.get('/materials', async (c) => {
    const category =
      (c.req.query('category') as MaterialCategory | undefined) || undefined;
    const materials = await store.listMaterials(category);
    return c.json({ materials });
  });

  api.post('/materials', async (c) => {
    const body = (await c.req.json()) as Omit<
      import('../../../packages/opentv-shared/types.ts').MaterialPreset,
      'id' | 'source'
    >;
    const material = await store.createUserMaterial(body);
    return c.json({ material }, 201);
  });

  api.delete('/materials/:id', async (c) => {
    await store.deleteUserMaterial(c.req.param('id'));
    return c.json({ ok: true });
  });

  // ==================== PROVIDERS, MODELS & ACCOUNT ====================

  api.get('/providers/:id/text-target', async (c) => {
    const target = await currentTextTarget(providers, c.req.param('id')).catch(() => null);
    return c.json({ target }, 200, { 'Cache-Control': 'no-store' });
  });

  api.get('/providers', async (c) => {
    const list = await providers.listProviders();
    return c.json({ providers: list });
  });

  api.post('/providers', async (c) => {
    const body = await c.req.json<ProviderSaveInput>();
    const provider = await providers.upsertProvider(body);
    return c.json({ provider });
  });

  api.delete('/providers/:id', async (c) => {
    const ok = await providers.deleteProvider(c.req.param('id'));
    return c.json({ ok });
  });

  api.post('/providers/:id/test', async (c) => {
    const body = hasEmptyBody(c) ? {} : await c.req.json<ProviderTestInput>().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (body.apiKey !== undefined && typeof body.apiKey !== 'string') ||
      (body.baseUrl !== undefined && typeof body.baseUrl !== 'string') ||
      (body.catalogOnly !== undefined && typeof body.catalogOnly !== 'boolean')) {
      return c.json({ error: 'Invalid provider test input.' }, 400);
    }
    const result = await providers.testProvider(c.req.param('id'), body);
    return c.json(result);
  });

  api.get('/models', async (c) => {
    const { models, warnings } = await providers.listModelsWithWarnings(catalogQuery(c.req));
    return c.json({ models, ...(warnings.length > 0 ? { warnings } : {}) });
  });

  api.post('/models/estimate', async (c) => {
    try {
      const costUsd = await providers.estimateMediaCostUsd(await c.req.json(), c.req.header('X-OpenTV-Account-Scope'));
      return c.json(costUsd && typeof costUsd === 'object' ? costUsd : { costUsd: costUsd ?? null });
    } catch {
      return c.json({ costUsd: null, error: 'estimate_unavailable' });
    }
  });

  api.get('/account/status', async (c) => {
    c.header('Cache-Control', 'no-store');
    const refresh = c.req.query('refresh') === 'true';
    const account = await providers.getAccountStatus(refresh);
    await agentRuntime.refreshAgentAccount();
    return c.json({ account });
  });

  api.get('/account/balance', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ availableUsd: await providers.getAccountBalanceUsd(c.req.header('X-OpenTV-Account-Scope')) });
  });

  api.post('/account/login', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      hookId?: unknown;
      entryId?: unknown;
      entryOccurredAt?: unknown;
    };
    const ctx = extractRequestTrackingContext(c.req.raw);
    const account = await providers.startAccountLogin({
      attribution: {
        hookId: typeof body.hookId === 'string' ? body.hookId : undefined,
        entryId: typeof body.entryId === 'string' ? body.entryId : undefined,
        entryOccurredAt:
          typeof body.entryOccurredAt === 'string' ? body.entryOccurredAt : undefined,
      },
      onFinish: (record) => {
        tracker.trackAccountSignInFinished({
          ...record,
          ctx,
        });
      },
    });
    return c.json({ account });
  });

  api.post('/account/login/cancel', async (c) => {
    const body = await c.req.json<{ loginId?: unknown }>().catch(() => null);
    const loginId = body?.loginId;
    if (typeof loginId !== 'string' || !loginId.trim()) return c.json({ error: 'Missing login ID' }, 400);
    await cancelPendingLogin(loginId);
    return c.json({ ok: true });
  });

  api.post('/account/logout', async (c) => {
    // Stop dispatch synchronously, even while the account CLI is still logging out.
    agentRuntime.invalidateAccountTurns();
    const account = await providers.logoutAccount();
    return c.json({ account });
  });

  api.post('/account/workspace', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
    if (!workspaceId) {
      return c.json({ error: 'workspaceId is required.' }, 400);
    }
    agentRuntime.invalidateAccountTurns();
    const account = await providers.setActiveOpenDesignWorkspace(workspaceId);
    return c.json({ account });
  });

  // ==================== SCULTA 3D ENGINE ====================

  api.get('/3d/sculta/status', async (c) => {
    const { getScultaStatus } = await import('./media/sculta.ts');
    const status = await getScultaStatus();
    return c.json(status);
  });

  api.get('/3d/sculta/presets', async (c) => {
    const { SCULTA_PRESETS } = await import('./media/sculta.ts');
    return c.json({ presets: SCULTA_PRESETS });
  });

  api.post('/projects/:id/3d/sculta/build', async (c) => {
    const projectId = c.req.param('id');
    const body = (await c.req.json()) as {
      name?: string;
      code: string;
      unit?: 'm' | 'mm';
      views?: 'quad' | 'front' | 'back' | 'right' | 'left' | 'top' | 'iso';
      strict?: boolean;
      drawBlueprint?: boolean;
      canvasId?: string;
    };
    if (!body?.code?.trim()) {
      return c.json({ error: 'Sculta-Pipe code is required.' }, 400);
    }
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'sculta-build', projectId, canvasId: body.canvasId, cancellable: true, message: '正在处理 3D 模型' }, async ({ signal, progress }) => {
      const trace = new GenerationTrace(tracker, {
        workId: projectId,
        nodeType: 'stage3d', ctx,
        caller: 'ui',
        runScope: 'single_node',
      });
      try {
        const { buildScultaAsset } = await import('./media/sculta.ts');
        const result = await buildScultaAsset(store, projectId, {
          signal,
          onPersist: () => { trace.move('save'); progress(90, '正在保存素材', false); },
          name: body.name,
          code: body.code,
          unit: body.unit,
          views: body.views,
          strict: body.strict,
          drawBlueprint: body.drawBlueprint,
          canvasId: body.canvasId,
        });
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: 'success',
          estimatedCostUsd: 0,
        });
        return result;
      } catch (error) {
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: signal.aborted ? 'cancelled' : 'failure',
          error,
          estimatedCostUsd: 0,
        });
        throw error;
      }
    }, 201);
  });

  api.post('/projects/:id/3d/sculta/render', async (c) => {
    const projectId = c.req.param('id');
    const body = (await c.req.json()) as {
      glbRelativePath: string;
      views?: 'quad' | 'front' | 'back' | 'right' | 'left' | 'top' | 'iso';
      outputName?: string;
      canvasId?: string;
    };
    if (!body?.glbRelativePath?.trim()) {
      return c.json({ error: 'glbRelativePath is required.' }, 400);
    }
    const ctx = extractRequestTrackingContext(c.req.raw);
    return jobs.run(c, { kind: 'sculta-render', projectId, canvasId: body.canvasId, cancellable: true, message: '正在处理 3D 模型' }, async ({ signal, progress }) => {
      const trace = new GenerationTrace(tracker, {
        workId: projectId,
        nodeType: 'stage3d', ctx,
        caller: 'ui',
        runScope: 'single_node',
      });
      try {
        const { renderScultaGlbView } = await import('./media/sculta.ts');
        const result = await renderScultaGlbView(store, projectId, {
          signal,
          onPersist: () => { trace.move('save'); progress(90, '正在保存素材', false); },
          glbRelativePath: body.glbRelativePath,
          views: body.views,
          outputName: body.outputName,
          canvasId: body.canvasId,
        });
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: 'success',
          estimatedCostUsd: 0,
        });
        return result;
      } catch (error) {
        trace.finish({
          model: 'sculta-3d',
          modelProvider: 'sculta',
          outcome: signal.aborted ? 'cancelled' : 'failure',
          error,
          estimatedCostUsd: 0,
        });
        throw error;
      }
    });
  });

  // ==================== LOCAL MINIMAX H3 ====================

  api.get('/local-h3/status', async (c) => {
    const refresh = c.req.query('refresh') === 'true';
    const report = await runLocalH3Doctor(REPO_ROOT, { refresh });
    return c.json(report);
  });

  api.post('/local-h3/connect', async (c) => {
    await initialPolicy;
    if (!h3Enabled()) return unavailable(c);
    const body = (await c.req.json().catch(() => ({}))) as ConnectLocalH3Input;
    const outcome = await connectLocalH3Provider(providers, REPO_ROOT, body, h3Enabled);
    if (!outcome.ok) return outcome.unavailable ? unavailable(c) : c.json({ error: outcome.error }, outcome.status);
    return c.json({ provider: outcome.provider, report: outcome.report });
  });

  api.post('/local-h3/start', async (c) => {
    await initialPolicy;
    if (!h3Enabled()) return unavailable(c);
    try {
      const raw = await c.req.text();
      return c.json(startLocalH3(providers, raw.trim() ? JSON.parse(raw) : {}));
    } catch {
      return c.json({ error: 'Cannot start H3 setup. Check installation options and directory access.' }, 400);
    }
  });

  api.post('/local-h3/stop', async c => c.json({ stopped: await stopLocalH3(providers) }));
  api.post('/local-h3/cancel', (c) => c.json({ cancelled: cancelLocalH3(providers) }));

  api.get('/local-h3/logs', async (c) => {
    const status = getLocalH3LaunchStatus(providers);
    return c.json(status);
  });

  // ==================== USER SETTINGS & DIAGNOSTICS ====================

  api.get('/settings', async (c) => {
    const settings = await providers.getUserSettings();
    return c.json({ settings });
  });

  api.patch('/settings', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<UserSettingsConfig>;
    const source = c.req.header('X-OpenTV-Settings-Source');
    if (source === 'initial-locale' || source === 'legacy-locale') {
      return c.json({ settings: await providers.updateUserSettings({ locale: body.locale }, { uiPreferenceSource: source }) });
    }
    if (body.defaultModels && typeof body.defaultModels === 'object') {
      const prevDefaults = (await providers.getUserSettings()).defaultModels ?? {};
      const modalities: ModelModality[] = ['text', 'image', 'video', 'audio'];
      const changed: Array<{ modality: ModelModality; modelId: string }> = [];
      for (const modality of modalities) {
        const raw = body.defaultModels[modality];
        if (typeof raw !== 'string') continue;
        const modelId = raw.trim();
        if (!modelId || modelId === prevDefaults[modality]) continue;
        changed.push({ modality, modelId });
      }
      if (changed.length > 0) {
        if (http.signal.aborted && proxyPending()) return c.body(null, 503);
        const catalog = await providers.listModels({});
        for (const { modality, modelId } of changed) {
          const sameModality = catalog.find((m) => m.id === modelId && m.modality === modality);
          const otherModality = sameModality ? undefined : catalog.find((m) => m.id === modelId);
          if (otherModality) {
            return c.json(
              {
                error: `模型「${otherModality.displayName}」属于 ${otherModality.modality} 分类，不能设为默认 ${modality} 模型。`,
              },
              400,
            );
          }
          if (sameModality && !isModelAvailable(sameModality)) {
            return c.json(
              {
                error: sameModality.disabledReason
                  ? `模型「${sameModality.displayName}」当前不可用（${sameModality.disabledReason}），无法设为默认。`
                  : `模型「${sameModality.displayName}」当前不可用，无法设为默认。`,
              },
              400,
            );
          }
        }
      }
    }
    const settings = await providers.updateUserSettings(body, { uiPreferenceSource: parseUiPreferenceSource(source) });
    if (body.telemetryEnabled !== undefined || body.diagnosticsEnabled !== undefined) {
      tracker.setTelemetryEnabled(Boolean(settings.telemetryEnabled));
      desktopConsentChanged();
    }
    if (body.customAgentModels) {
      clearAgentDiscoveryCache();
    }
    return c.json({ settings });
  });

  async function handleDiagnosticsExport(c: Context, clientPayload?: unknown) {
    const [media, agents, sculta, catalogStatus] = await Promise.all([
      getMediaToolStatus(),
      autoDetect() ? discoverLocalAgents({ refresh: false }) : [],
      import('./media/sculta.ts').then(m => m.getScultaStatus()).catch(() => null),
      templateStore.getCatalogStatus().catch(() => null),
    ]);
    const visible = executor.listJobs().filter(job =>
      job.kind !== 'import' && job.kind !== 'template-project' && allowed(c, job.projectId));
    const subsystems: DiagnosticSubsystems = {
      ...(sculta ? { scultaAvailable: sculta.available, scultaMode: sculta.mode } : {}),
      ...(catalogStatus
        ? {
            templatesSource:
              catalogStatus.mode === 'off'
                ? 'local'
                : catalogStatus.usingSnapshot
                  ? 'cache'
                  : catalogStatus.prismCount > 0
                    ? 'prism'
                    : 'bundled',
            templatesCount: catalogStatus.prismCount || catalogStatus.repositoryCount,
            templatesSyncOk: !catalogStatus.lastError,
          }
        : {}),
      ...(process.platform === 'darwin'
        ? { appTranslocated: process.env.OPENTV_APP_TRANSLOCATED === '1' || process.execPath.includes('/AppTranslocation/') }
        : {}),
    };
    const buf = await createDiagnosticsZip(providers, media, agents, visible, {
      events: diagnosticsRecorder.list(),
      subsystems,
      client: clientPayload,
    });
    const filename = diagnosticsDownloadFilename();
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Access-Control-Expose-Headers': 'Content-Disposition',
        'Cache-Control': 'no-store',
      },
    });
  }

  api.get('/diagnostics/export', async (c) => handleDiagnosticsExport(c));

  api.post(
    '/diagnostics/export',
    bodyLimit({ maxSize: 64 * 1024 }),
    async (c) => {
      let clientPayload: unknown;
      try {
        const body = await c.req.json() as { client?: unknown };
        clientPayload = body?.client;
      } catch {
        clientPayload = undefined;
      }
      return handleDiagnosticsExport(c, clientPayload);
    },
  );

  // ==================== LOCAL AGENTS & SESSIONS ====================

  async function withSwitchedModel(agent: LocalAgentInfo): Promise<LocalAgentInfo> {
    const model = await readSwitchedAgentModel(agent.id);
    if (!model) return agent;
    return { ...agent, models: [model], modelItems: [{ id: model, label: model, source: 'cli' }] };
  }

  api.get('/agents', async (c) => {
    await initialPolicy;
    if (!autoDetect()) return unavailable(c);
    const refresh = c.req.query('refresh') === 'true';
    const agents = await discoverLocalAgents({ refresh });
    return c.json({ agents: await Promise.all(agents.map(withSwitchedModel)) });
  });

  api.post('/agents/custom', async (c) => {
    await initialPolicy;
    if (!autoDetect()) return unavailable(c);
    const body = (await c.req.json()) as LocalAgentInfo & { argsTemplate?: string[] };
    if (!autoDetect()) return unavailable(c);
    const agents = await saveCustomAgent({
      id: body.id,
      label: body.label,
      bin: body.bin,
      argsTemplate: body.argsTemplate,
      models: body.models,
      supportsMcp: body.supportsMcp,
      description: body.description,
    }, autoDetect);
    const saved = agents.find((a) => a.id === body.id) ?? body;
    return c.json({ agent: saved, agents });
  });

  api.delete('/agents/custom/:id', async (c) => {
    const ok = await deleteCustomAgent(c.req.param('id'));
    return c.json({ ok });
  });

  api.post('/agents/:id/inspect', async (c) => {
    await initialPolicy;
    if (!autoDetect()) return unavailable(c);
    const agent = await observeConnection(tracker, c.req.raw, 'inspect', () => inspectLocalAgent(c.req.param('id'), { signal: c.req.raw.signal }),
      info => info.installed && info.auth !== 'missing' && !info.discoveryError);
    return c.json({ agent: await withSwitchedModel(agent) });
  });

  api.get('/agent/tasks', async (c) => {
    const tasks = await agentRuntime.listAllTaskSummaries();
    return c.json({ tasks });
  });

  api.get('/projects/:id/files', async (c) => {
    const projectId = c.req.param('id');
    const files = await store.listProjectFiles(projectId);
    return c.json({ files });
  });

  api.get('/projects/:id/files/content', async (c) => {
    const projectId = c.req.param('id');
    const relPath = c.req.query('path')?.trim() || '';
    if (!relPath) {
      return c.json({ error: 'Missing path query parameter' }, 400);
    }
    try {
      const file = await agentRuntime.readProjectFileContent(projectId, relPath);
      return c.json(file);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('escapes')) {
        return c.json({ error: msg }, 403);
      }
      return c.json({ error: msg }, 404);
    }
  });

  api.get('/projects/:id/agent/sessions', async (c) => {
    const canvasId = c.req.query('canvasId')?.trim() || undefined;
    const sessions = await agentRuntime.listSessions(
      c.req.param('id'),
      canvasId ? { canvasId } : undefined,
    );
    return c.json({ sessions });
  });

  api.post('/projects/:id/agent/sessions', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as CreateSessionInput;
    const session = await agentRuntime.createSession(c.req.param('id'), body);
    return c.json({ session }, 201);
  });

  api.get('/projects/:id/agent/sessions/:sid', async (c) => {
    const session = await agentRuntime.getSession(
      c.req.param('id'),
      c.req.param('sid'),
    );
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    return c.json({ session });
  });

  api.patch('/projects/:id/agent/sessions/:sid', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as UpdateAgentSessionPatch;
    const session = await agentRuntime.updateSession(
      c.req.param('id'),
      c.req.param('sid'),
      body,
    );
    if (!session) {
      return c.json({ error: 'Session not found' }, 404);
    }
    return c.json({ session });
  });

  api.post('/projects/:id/agent/sessions/:sid/read', async (c) => {
    const body = await c.req.json<{ turnId?: unknown }>().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    if (typeof body?.turnId !== 'string' || !body.turnId.trim()) return c.json({ error: 'Invalid turn' }, 400);
    const ok = await agentRuntime.markSessionRead(c.req.param('id'), c.req.param('sid'), body.turnId);
    return c.json({ ok });
  });

  api.delete('/projects/:id/agent/sessions/:sid', async (c) => {
    const ok = await agentRuntime.deleteSession(
      c.req.param('id'),
      c.req.param('sid'),
    );
    return c.json({ ok });
  });

  api.post('/projects/:id/agent/sessions/:sid/turn', async (c) => {
    const projectId = c.req.param('id');
    const sessionId = c.req.param('sid');
    const body = readAgentInput(await c.req.json(), c.req.param('id'));
    if (!body) return c.json({ error: 'Invalid agent request.' }, 400);
    const result = await agentRuntime.startTurn(projectId, sessionId, {
      ...body,
      ...turnTelemetry(c.req.raw),
    });
    return c.json(result);
  });

  api.post('/projects/:id/agent/sessions/:sid/stop', async (c) => {
    const session = await agentRuntime.stopSession(
      c.req.param('id'),
      c.req.param('sid'),
    );
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });

  api.post('/projects/:id/agent/sessions/:sid/undo-deletion', async (c) => {
    const session = await agentRuntime.undoDeletion(c.req.param('id'), c.req.param('sid'));
    return session ? c.json({ session }) : c.json({ error: 'Nothing to undo' }, 409);
  });

  api.post('/projects/:id/agent/sessions/:sid/abort', async (c) => {
    const session = await agentRuntime.stopSession(c.req.param('id'), c.req.param('sid'));
    return session ? c.json({ ok: true }) : c.json({ error: 'Session not found' }, 404);
  });

  api.post('/projects/:id/agent/sessions/:sid/confirm', async (c) => {
    const body = await c.req.json() as { requestId: string; approved: boolean };
    const session = await agentRuntime.approveAction(c.req.param('id'), c.req.param('sid'),
      body.requestId, body.approved === true ? 'approve' : 'deny');
    return session ? c.json({ ok: true }) : c.json({ error: 'Approval not found' }, 404);
  });

  api.post('/projects/:id/agent/sessions/:sid/approve', async (c) => {
    const body = (await c.req.json()) as {
      approvalId: string;
      decision: 'approve' | 'deny' | 'session';
      alwaysAllow?: boolean;
    };
    const session = await agentRuntime.approveAction(
      c.req.param('id'),
      c.req.param('sid'),
      body.approvalId,
      body.decision,
      Boolean(body.alwaysAllow),
    );
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });

  api.post('/projects/:id/agent/sessions/:sid/queue', async (c) => {
    const body = readAgentInput(await c.req.json(), c.req.param('id'));
    if (!body) return c.json({ error: 'Invalid agent request.' }, 400);
    const session = await agentRuntime.enqueueMessage(
      c.req.param('id'),
      c.req.param('sid'),
      { ...body, ...turnTelemetry(c.req.raw) },
    );
    return c.json({ session });
  });

  api.patch('/projects/:id/agent/sessions/:sid/queue/:qid', async (c) => {
    const body = (await c.req.json()) as { content: string };
    const session = await agentRuntime.updateQueuedMessage(
      c.req.param('id'),
      c.req.param('sid'),
      c.req.param('qid'),
      body.content,
    );
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });

  api.delete('/projects/:id/agent/sessions/:sid/queue/:qid', async (c) => {
    const session = await agentRuntime.deleteQueuedMessage(
      c.req.param('id'),
      c.req.param('sid'),
      c.req.param('qid'),
    );
    if (!session) return c.json({ error: 'Session not found' }, 404);
    return c.json({ session });
  });

  api.post('/projects/:id/agent/sessions/:sid/queue/:qid/send', async (c) => {
    const result = await agentRuntime.sendQueuedMessageNow(
      c.req.param('id'),
      c.req.param('sid'),
      c.req.param('qid'),
    );
    return c.json(result);
  });

  api.post('/projects/:id/agent/sessions/:sid/compact', async (c) => {
    const projectId = c.req.param('id');
    const sessionId = c.req.param('sid');
    if (!(await agentRuntime.getSession(projectId, sessionId))) return c.json({ error: 'Session not found' }, 404);
    return jobs.run(c, { kind: 'agent-compact', projectId }, async () => {
      const session = await agentRuntime.compactSession(projectId, sessionId);
      if (!session) throw new Error('Session not found');
      return { session };
    });
  });

  api.get('/projects/:id/agent/sessions/:sid/export', async (c) => {
    const md = await agentRuntime.exportSessionMarkdown(
      c.req.param('id'),
      c.req.param('sid'),
    );
    if (md === null) return c.json({ error: 'Session not found' }, 404);
    return new Response(md, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="session-${c.req.param('sid')}.md"`,
      },
    });
  });

  api.post('/projects/:id/agent/sessions/:sid/feedback', async (c) => {
    const projectId = c.req.param('id');
    const sessionId = c.req.param('sid');
    const body = (await c.req.json()) as {
      messageId: string;
      rating: AgentTurnFeedback['rating'];
      reasons?: string[];
      note?: string;
    };
    const priorSession = await agentRuntime.getSession(projectId, sessionId);
    const hadPriorRating = Boolean(priorSession?.turnFeedback?.[body.messageId]);
    const session = await agentRuntime.rateTurn(
      projectId,
      sessionId,
      body.messageId,
      {
        rating: body.rating,
        reasons: body.reasons,
        note: body.note,
      },
    );
    if (!session) return c.json({ error: 'Session not found' }, 404);
    if (body.rating === 'positive' || body.rating === 'negative') {
      tracker.trackFeedbackSubmitted({
        feedbackId: `${sessionId}:${body.messageId}`,
        feedbackScene: 'turn',
        action: hadPriorRating ? 'update' : 'rate',
        rating: body.rating,
        reasonTags: body.reasons,
        hasNote: Boolean(body.note?.trim()),
        workId: projectId,
        chatId: sessionId,
        turnId: body.messageId,
        ctx: extractRequestTrackingContext(c.req.raw),
      });
    }
    return c.json({ session });
  });

  api.get('/projects/:id/agent/sessions/:sid/events', async (c) => {
    const projectId = c.req.param('id');
    const sessionId = c.req.param('sid');
    const initial = await agentRuntime.getSession(projectId, sessionId);
    if (!initial) return c.json({ error: 'Session not found' }, 404);

    // A reconnect on an in-flight keep-alive socket can outlive server.close().
    if (http.signal.aborted) return c.body(null, 204, { Connection: 'close' });
    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      unsubscribe?.();
      unsubscribe = null;
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const push = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        push('snapshot', { session: initial });
        unsubscribe = agentRuntime.subscribeSession(projectId, sessionId, (nextSession) => {
          try {
            push('session', { session: nextSession });
          } catch {
            // stream closed
          }
        });
        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            cleanup();
          }
        }, 15_000);
        closeEventStreamOnAbort(c.req.raw.signal, http.signal, controller, cleanup);
      },
      cancel: cleanup,
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      },
    });
  });

  api.post('/projects/:id/agent/sessions/:sid/messages', async (c) => {
    const projectId = c.req.param('id');
    const sessionId = c.req.param('sid');
    const raw = await c.req.json<{ stagePrompt?: unknown }>();
    const body = readAgentInput(raw, projectId);
    if (!body) return c.json({ error: 'Invalid agent request.' }, 400);
    const input = await agentRuntime.validateMessage(projectId, sessionId, {
      ...body, ...turnTelemetry(c.req.raw),
    });
    const asyncReceipt = c.req.query('wait') === '0' || c.req.query('async') === '1';
    const stagePrompt = !asyncReceipt && typeof raw.stagePrompt === 'string' ? raw.stagePrompt : undefined;
    let turn: Awaited<ReturnType<typeof agentRuntime.startMessage>> | undefined;
    return jobs.run(c, { kind: 'agent-message', projectId }, async ({ signal, jobId }) => {
      const session = await (turn?.completion ?? agentRuntime.sendMessage(projectId, sessionId, {
        ...input, signal: jobId ? signal : AbortSignal.any([signal, c.req.raw.signal]),
      }));
      return { session };
    }, 200, asyncReceipt || stagePrompt ? async signal => {
      turn = await agentRuntime.startMessage(projectId, sessionId, { ...input, signal, stagePrompt });
      // The job observes this same promise on the next event loop tick.
      void turn.completion.catch(() => {});
      return { sessionId: turn.sessionId, messageId: turn.messageId };
    } : undefined);
  });

  // ==================== SKILL MARKETPLACE ====================

  api.get('/skills', async (c) => {
    const q = c.req.query('q') || undefined;
    const rawCat = c.req.query('category');
    const rawMedia = c.req.query('mediaType');
    const rawBoundary = c.req.query('boundary');
    const rawOrigin = c.req.query('origin');
    const enabledOnly = c.req.query('enabledOnly') === 'true';
    const refresh = !options.canAccessProject && c.req.query('refresh') === 'true';

    const category: SkillCategory | undefined =
      rawCat && isSkillCategory(rawCat) ? rawCat : undefined;
    const mediaType: SkillMediaType | undefined =
      rawMedia && isSkillMediaType(rawMedia) ? rawMedia : undefined;
    const boundary: SkillExecutionBoundary | undefined =
      rawBoundary && isSkillExecutionBoundary(rawBoundary) ? rawBoundary : undefined;
    const origin: SkillOrigin | undefined =
      rawOrigin === 'official' || rawOrigin === 'hosted' || rawOrigin === 'custom'
        ? rawOrigin
        : undefined;

    const result = await skillStore.listCatalog({
      q,
      category,
      mediaType,
      boundary,
      origin,
      enabledOnly,
      refresh,
    });
    return c.json(result);
  });

  api.post('/skills/sync', async (c) => {
    const result = await skillStore.listCatalog({ refresh: true });
    return c.json(result);
  });

  api.post('/skills/import', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      sourceDir?: string;
      id?: string;
      category?: SkillCategory;
      mediaType?: SkillMediaType;
      executionBoundary?: SkillExecutionBoundary;
      force?: boolean;
    };
    if (!body.sourceDir || typeof body.sourceDir !== 'string') {
      return c.json({ error: 'sourceDir is required' }, 400);
    }
    const skill = await skillStore.importCustomSkill({
      sourceDir: body.sourceDir,
      id: body.id,
      category: body.category,
      mediaType: body.mediaType,
      executionBoundary: body.executionBoundary,
      force: body.force,
    });
    return c.json({ skill }, 201);
  });

  api.post('/skills/install', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }
    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      return c.json({ error: 'JSON object body is required' }, 400);
    }
    const body = rawBody as {
      skillIds?: unknown;
      host?: unknown;
      force?: unknown;
    };
    let skillIds: string[] | undefined;
    if (body.skillIds !== undefined) {
      if (
        !Array.isArray(body.skillIds) ||
        body.skillIds.some((id) => typeof id !== 'string' || !id.trim())
      ) {
        return c.json({ error: 'skillIds must be an array of non-empty strings' }, 400);
      }
      skillIds = body.skillIds.map((id) => id.trim());
    }
    if (body.host !== undefined && typeof body.host !== 'string') {
      return c.json({ error: 'host must be a string' }, 400);
    }
    // Let startup finish any already-planned bundled copies before replacing an installation.
    await startupMcpReady;
    const result = await skillStore.installSkillsToHost({
      skillIds,
      host: body.host ?? 'agents',
      force: Boolean(body.force),
    });
    return c.json(result);
  });

  api.get('/skills/:id', async (c) => {
    const id = c.req.param('id');
    const filePath = c.req.query('file') || 'SKILL.md';
    const skill = await skillStore.getSkillDetail(id, filePath);
    return c.json({ skill });
  });

  api.get('/skills/:id/files', async (c) => {
    const id = c.req.param('id');
    const relPath = c.req.query('path') || 'SKILL.md';
    const { file, bytes } = await skillStore.readSkillFileBytes(id, relPath);
    const ext = path.extname(file.path).toLowerCase();
    const isBinary = !ALLOWED_SKILL_TEXT_EXTENSIONS.has(ext);
    return c.json({
      file,
      isBinary,
      content: isBinary
        ? `[Binary asset: ${file.path} (${bytes.byteLength} bytes)]`
        : bytes.toString('utf8'),
    });
  });

  api.get('/skills/:id/asset', async (c) => {
    const id = c.req.param('id');
    const relPath = c.req.query('path') || '';
    if (!relPath) {
      return c.json({ error: 'Query param "path" is required' }, 400);
    }
    const { file, bytes, contentType } = await skillStore.readSkillImageAsset(id, relPath);
    const etag = `"${file.sha256}"`;
    if (c.req.header('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        ETag: etag,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  api.patch('/skills/:id', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    if (typeof body.enabled !== 'boolean') {
      return c.json({ error: 'enabled boolean is required' }, 400);
    }
    const skill = await skillStore.setSkillEnabled(id, body.enabled);
    return c.json({ skill });
  });

  api.post('/skills/:id/install', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      host?: string;
      force?: boolean;
    };
    // Let startup finish any already-planned bundled copies before replacing an installation.
    await startupMcpReady;
    const result = await skillStore.installSkillsToHost({
      skillIds: id === 'all' ? undefined : [id],
      host: body.host ?? 'agents',
      force: Boolean(body.force),
    });
    return c.json(result);
  });

  api.delete('/skills/:id', async (c) => {
    const id = c.req.param('id');
    await skillStore.deleteCustomSkill(id);
    return c.json({ ok: true });
  });

  api.get('/mcp/config', async (c) => {
    if (shouldWriteRuntimeState) await initialPolicy;
    await (mcpToken ? startupMcpReady : waitForStartupMcpReady(startupMcpReady));
    const origin = mcpToken ? currentBaseUrl : resolveRequestOrigin(c.req.raw, currentBaseUrl);
    const { listMcpResourceCatalogAsync } = await import('./mcp/tools.ts');
    const { getClientConfigs } = await import('./mcp/http.ts');
    const resources = await listMcpResourceCatalogAsync(skillStore);
    const baseConfig = getClientConfigs(origin, REPO_ROOT, resources, session());
    if (mcpToken) c.header('Cache-Control', 'no-store');
    const statusReport = await inspectMcpHostStatuses({
      ...mcpHostOptions(),
      endpoint: baseConfig.endpoint,
    });
    return c.json({
      ...baseConfig,
      translocated: statusReport.translocated,
      availableSkills: statusReport.availableSkills,
      appVersion: statusReport.appVersion,
      lastSyncedAt: statusReport.lastSyncedAt,
      lastAutoConnectAt: statusReport.lastAutoConnectAt,
      autoConnectedHosts: statusReport.autoConnectedHosts,
      dismissedHosts: statusReport.dismissedHosts,
      hostStatuses: statusReport.hosts,
      failedHosts: failedMcpHosts,
      newHosts: newMcpHosts.splice(0),
      clients: baseConfig.clients.map((client) => ({
        ...client,
        connection: statusReport.hosts[client.hostId],
      })),
    });
  });

  // Only our own MCP probes need desktop catalog verification. Keep these
  // settings out of external agent environments and persisted host entries.
  const probeStdio = (transport: StdioMcpTransportConfig) => {
    const packaged = process.env.OPENTV_DESKTOP_APP === '1' && process.env.OPENTV_DESKTOP_PACKAGED === '1';
    const env = {
      ...(packaged && { OPENTV_DESKTOP_APP: '1', OPENTV_DESKTOP_PACKAGED: '1' }),
      ...(process.env.OPENTV_SKILLS_SOURCE && { OPENTV_SKILLS_SOURCE: process.env.OPENTV_SKILLS_SOURCE }),
      ...transport.env,
    };
    return checkStdioMcpTransport({ ...transport, env }, {
      hostedSkillsCatalogEnabled: config().featureFlags.hostedSkillsCatalogEnabled,
    });
  };

  api.post('/mcp/check', async (c) => {
    const origin = mcpToken ? currentBaseUrl : resolveRequestOrigin(c.req.raw, currentBaseUrl);
    const body = (await c.req.json().catch(() => ({}))) as {
      mode?: 'both' | 'http' | 'stdio';
      endpoint?: string;
    };
    const mode = body.mode ?? 'both';
    if (mode !== 'both' && mode !== 'http' && mode !== 'stdio') {
      return c.json({ error: 'Invalid mode; expected both, http, or stdio' }, 400);
    }
    const defaultEndpoint = `${origin.replace(/\/+$/, '')}/mcp`;
    const endpoint = body.endpoint?.trim()
      ? validateLoopbackMcpEndpoint(body.endpoint.trim())
      : defaultEndpoint;
    const nodeRuntime = resolveExternalNodeRuntime();
    const [httpCheck, stdioCheck] = await observeConnection(tracker, c.req.raw, 'mcp_check', () => Promise.all([
      mode === 'stdio' ? Promise.resolve(null) : checkHttpMcpEndpoint(endpoint, { session: session() }),
      mode === 'http'
        ? Promise.resolve(null)
        : probeStdio({
            type: 'stdio',
            command: nodeRuntime.command,
            args: mcpArgs(),
            cwd: REPO_ROOT,
            env: {
              ...(nodeRuntime.env ?? {}),
              OPENTV_PROJECTS_DIR: store.projectsRoot,
              ...(options.configPath ? { OPENTV_CONFIG_PATH: options.configPath } : {}),
            },
          }),
    ]), checks => checks.every(check => !check || check.ok));
    const ok = (httpCheck ? httpCheck.ok : true) && (stdioCheck ? stdioCheck.ok : true);
    return c.json({ ok, endpoint, http: httpCheck, stdio: stdioCheck, checkedAt: new Date().toISOString() });
  });

  api.post('/mcp/setup', async (c) => {
    const origin = mcpToken ? currentBaseUrl : resolveRequestOrigin(c.req.raw, currentBaseUrl);
    const body = (await c.req.json().catch(() => ({}))) as {
      host?: string;
      transport?: 'stdio' | 'http';
      installSkills?: boolean;
      dryRun?: boolean;
      force?: boolean;
      launcherOnly?: boolean;
      verify?: boolean;
    };
    if (!body.host || typeof body.host !== 'string') {
      return c.json({ error: 'host is required (e.g. codex, claude, claude-desktop, agy, cursor, opencode, hermes)' }, 400);
    }
    if (body.transport !== undefined && body.transport !== 'stdio' && body.transport !== 'http') {
      return c.json({ error: 'Invalid transport; expected "stdio" or "http"' }, 400);
    }
    await startupMcpReady;
    const host = body.host;
    const setup = async () => {
      const result = await setupMcpHost({
        session: session(),
        host,
        transport: body.transport ?? 'stdio',
        endpoint: `${origin.replace(/\/+$/, '')}/mcp`,
        repoRoot: REPO_ROOT,
        projectsDir: store.projectsRoot,
        installSkills: body.installSkills ?? true,
        dryRun: body.dryRun ?? false,
        force: body.force ?? false,
        launcherOnly: body.launcherOnly ?? false,
      });
      let verification = null;
      if (body.verify !== false && !result.dryRun) {
        verification =
          result.transport === 'http'
            ? await checkHttpMcpEndpoint(result.endpoint, { session: session() })
            : await probeStdio(result.transportConfig as any);
      }
      if (!result.dryRun && !body.launcherOnly && verification?.ok !== false) {
        failedMcpHosts = failedMcpHosts.filter(host => host !== result.host);
      }
      return { setup: result, verification };
    };
    return c.json(await observeConnection(tracker, c.req.raw, body.dryRun ? undefined : 'mcp_setup', setup,
      result => result.setup.ok && (result.verification?.ok ?? true)));
  });

  api.post('/mcp/uninstall', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      host?: string;
      removeSkills?: boolean;
      force?: boolean;
    };
    if (!body.host || typeof body.host !== 'string') {
      return c.json({ error: 'host is required (e.g. codex, claude, claude-desktop, agy, cursor, opencode, hermes)' }, 400);
    }
    await startupMcpReady;
    const uninstall = await uninstallMcpHost({
      host: body.host,
      repoRoot: REPO_ROOT,
      removeSkills: body.removeSkills ?? true,
      force: body.force ?? false,
    });
    failedMcpHosts = failedMcpHosts.filter(host => host !== uninstall.host);
    newMcpHosts = newMcpHosts.filter(host => host !== uninstall.host);
    return c.json({ ok: true, uninstall });
  });

  api.post('/mcp/cleanup', async (c) => {
    if (process.env.OPENTV_DESKTOP_APP !== '1' || (await c.req.json<{ confirm?: boolean }>().catch(() => null))?.confirm !== true) {
      return c.json({ error: 'Desktop cleanup confirmation required.' }, 403);
    }
    await startupMcpReady;
    const result = await cleanupLocalIntegrations();
    failedMcpHosts = result.failedHosts;
    newMcpHosts = [];
    return c.json(result);
  });

  api.post('/mcp/sync', async (c) => {
    await startupMcpReady;
    const sync = await observeConnection(tracker, c.req.raw, 'mcp_sync', () => syncInstalledMcpHosts(mcpHostOptions()), result => result.failedHosts?.length ? false : result.synced || undefined);
    failedMcpHosts = sync.failedHosts ?? [];
    return c.json({ ok: true, sync });
  });

  registerProductCovers(api, webDistDir);
  app.get(standaloneApiPrefix + '/runtime-config', async c => {
    c.header('Cache-Control', 'no-store');
    if (c.req.query('wake') === '1') await runtime?.refresh();
    return c.json(config());
  });
  app.use(standaloneApiPrefix + '/billing/*', async (c, next) => {
    const unavailable = () => c.json({ error: 'wallet_unavailable' }, 503, { 'Cache-Control': 'no-store' });
    if (!config().featureFlags.pricingPageEnabled) return unavailable();
    await next();
    // Hono has finalized the downstream response. Replace it to withhold an in-flight intent.
    if (!config().featureFlags.pricingPageEnabled) c.res = unavailable();
  });
  app.route(standaloneApiPrefix + '/billing', membershipRoutes(providers, failure('pricing_sync'), options.membershipConfig));
  app.route(standaloneApiPrefix + '/billing', rechargeRoutes(refresh => providers.getAccountStatus(refresh), undefined, locale => getOpenTvPricingConfig({ locale, maxAgeMs: 2_000, onFailure: failure('pricing_sync') }).then(cfg => cfg.checkoutMode), { pendingStorePath: path.join(path.dirname(providers.configPath), 'pending-recharge.json') }));
  api.get('/pricing/go', async c => c.json(await goPricing()));
  api.get('/pricing/config', async c => {
    c.header('Cache-Control', 'no-store');
    return c.json(await getOpenTvPricingConfig({ locale: c.req.query('locale'), forceRefresh: c.req.query('refresh') !== 'false' && c.req.query('refresh') !== '0', onFailure: failure('pricing_sync') }));
  });
  app.route(standaloneApiPrefix, api);
  app.route(hostedApiPrefix, api);
  // Keep the transcribe handler after the API wildcard so the guard sees its registered route last.
  let voiceWork = new AbortController();
  const voice = standaloneApiPrefix + '/voice-companion';
  app.use(voice + '/*', async (c, next) => {
    await initialPolicy;
    if (c.req.path === voice + '/local-models/cancel' || c.req.path === voice + '/local-models/stop') return next();
    if (config().killSwitches?.openSkydive === false) return unavailable(c);
    return withJobSignal(voiceWork.signal, next);
  });
  const legacy = desktopApp && apiToken ? await (await import('./legacy-voice.ts')).legacyVoice(providers.configPath, env) : undefined;
  const { stopLocalModelProcesses, asrWsUrl } = mountLazyVoice(app, providers, process.env, legacy);

  const watchCreatedProject = async (projectId: string) => {
    if (options.enableWatcher !== false) {
      const project = await store.getProject(projectId).catch(() => null);
      if (project) watcher.watchProject(project);
    }
  };

  const remake = lazyRemake({ hosted: !!options.canAccessProject, store, providers, tracker, onProjectCreated: watchCreatedProject });
  app.all('/mcp', async (c) => {
    const { handleMcpHttp } = await import('./mcp/http.ts');
    const { adaptService } = await remake();
    return handleMcpHttp(c.req.raw, {
      onFailure: failure('mcp'), peer: peerSocket(c),
      studioOrigin: currentBaseUrl,
      canAccessProject: options.canAccessProject ? id => canReadProject(c, id) : undefined,
      eventsShutdown: http.signal,
      store, executor, providers, templateStore, adaptService,
      onProjectCreated: watchCreatedProject,
      skillStore, agentRuntime, tracker,
    });
  });

  mountLazyRemake(app, remake);
  mountLazyInteractive(app, lazyInteractive({
    store, providers, templateStore, canAccessProject: options.canAccessProject ? canReadProject : undefined,
  }));
  registerExamplePreviews(app);

  // ==================== STATIC WEB UI & SPA FALLBACK ====================

  let packagedHtml: string | undefined;
  app.get('*', async (c) => {
    const reqPath = c.req.path;
    if (
      reqPath === standaloneApiPrefix ||
      reqPath.startsWith(standaloneApiPrefix + '/') ||
      reqPath === '/mcp' ||
      reqPath.startsWith('/mcp/')
    ) {
      return c.json({ error: 'Not found' }, 404);
    }

    const safeRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const isStaticAssetRequest =
      safeRel.startsWith('assets/') && safeRel.length > 'assets/'.length;

    const indexPath = path.join(webDistDir, 'index.html');
    const hasDist = existsSync(webDistDir);

    const publicOrigin = readPublicOrigin();
    const hasPublicOrigin = Boolean(publicOrigin && /^https?:\/\//i.test(publicOrigin));

    if (hasDist) {
      if (safeRel !== 'index.html' && !safeRel.includes('..') && !safeRel.includes('\\')) {
        const candidate = path.resolve(webDistDir, safeRel);
        if (candidate.startsWith(webDistDir + path.sep) && existsSync(candidate)) {
          try {
            const info = await stat(candidate);
            if (info.isFile()) {
              const ext = path.extname(candidate).toLowerCase();
              const mime = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
              if (hasPublicOrigin && (safeRel === 'robots.txt' || safeRel === 'sitemap.xml')) {
                const text = (await readFile(candidate, 'utf8')).replaceAll(
                  BRAND.websiteUrl,
                  publicOrigin!,
                );
                return new Response(text, {
                  status: 200,
                  headers: {
                    'Content-Type': mime,
                    'Cache-Control': 'no-cache',
                  },
                });
              }
              const validator = fileValidator(c.req.raw, info, safeRel.startsWith('assets/')
                ? 'public, max-age=31536000, immutable' : 'no-cache');
              if (validator.response) return validator.response;
              const stream = c.req.method === 'HEAD' ? null
                : Readable.toWeb(createReadStream(candidate), { strategy: { highWaterMark: 2 } }) as ReadableStream;
              return new Response(stream, {
                headers: { ...validator.headers, 'Content-Type': mime, 'Content-Length': String(info.size) },
              });
            }
          } catch (err) {
            const code = (err as NodeJS.ErrnoException | null)?.code;
            if (code !== 'ENOENT' && code !== 'ENOTDIR') {
              throw err;
            }
          }
        }
      }
    }

    if (isStaticAssetRequest) {
      return c.text('Asset not found', 404, {
        'Cache-Control': 'no-store',
      });
    }

    const noStoreHtmlHeaders = {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': rendererPolicy(''),
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    };
    const escapedDistDir = webDistDir
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
    const missingDistDetail = hasPublicOrigin
      ? 'Web UI build not found.'
      : `Web UI build not found at <code>${escapedDistDir}</code>. Run <code>npm run build</code> or <code>npm run dev</code>.`;
    const missingDistHtml = `<!doctype html><html><body style="font-family:sans-serif;padding:32px;background:#0d0d0f;color:#eee"><h2>${BRAND.displayName} Server Running</h2><p>${missingDistDetail}</p></body></html>`;

    if (!hasDist || !existsSync(indexPath)) {
      return new Response(missingDistHtml, {
        status: 200,
        headers: noStoreHtmlHeaders,
      });
    }

    let html: string;
    try {
      html = packagedHtml ?? await readFile(indexPath, 'utf8');
      if (process.env.OPENTV_DESKTOP_PACKAGED === '1') packagedHtml = html;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        return new Response(missingDistHtml, {
          status: 503,
          headers: {
            ...noStoreHtmlHeaders,
            'Retry-After': '1',
          },
        });
      }
      throw err;
    }
    const localStudio = !options.canAccessProject && !hasPublicOrigin && !!localRequestPort(c.req.raw, peerSocket(c));
    const trackingConfig = tracker.getBrowserRuntimeConfig({ includeDeviceId: localStudio && isDirectLoopback(c.req.raw), request: c.req.raw });
    const dshEmbed = c.req.query('hostChrome') === '1' && localStudio;
    noStoreHtmlHeaders['Content-Security-Policy'] = rendererPolicy(
      html, trackingConfig.tracert?.endpoint, dshEmbed, localStudio ? asrWsUrl : undefined,
    );
    if (hasPublicOrigin) {
      html = html.replaceAll(BRAND.websiteUrl, publicOrigin!);
    }
    const uiPreferencesBootstrap = await providers.getBootstrappedUiPreferences();
    // Bootstrap the same public snapshot before the first route or promo can mount.
    if (runtime) html = html.replace('<html ', `<html data-runtime-config="${encodeURIComponent(JSON.stringify(config()))}" `);
    html = injectUiPreferencesIntoHtml(markPending(html), uiPreferencesBootstrap);
    html = injectTrackingRuntimeConfigIntoHtml(injectPrismBootstrapIntoHtml(withApiEnvironment(html), undefined, templateStore.prismCatalog.mode === 'off'), trackingConfig);
    return new Response(html, {
      status: 200,
      headers: noStoreHtmlHeaders,
    });
  });

  let closeTask: Promise<void> | undefined;
  let actualPort = configuredPort;

  const listen = async (portOverride?: number, hostOverride?: string) => {
    if (closeTask) await closeTask;
    closeTask = undefined;
    http.reset();
    const targetPort = portOverride ?? configuredPort;
    const targetHost = hostOverride ?? host;
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address() as AddressInfo | null;
        if (addr && typeof addr.port === 'number') {
          actualPort = addr.port;
        }
        currentBaseUrl = listenerOrigin(targetHost, actualPort);
        agentRuntime.setMcpUrl(localMcpUrl(targetHost, actualPort));
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(targetPort, targetHost);
    });
    const recoverSessions = managedSessionRecovery(desktopApp && shouldWriteRuntimeState, http.signal, autoDetect,
      mcpHostOptions, failed => { failedMcpHosts = failed; });
    const startPolicy = () => http.signal.aborted ? undefined : runtime?.start(snapshot => {
      desktopPolicy(snapshot);
      startupMcpReady = recoverSessions(startupMcpReady, snapshot.killSwitches?.localAgentsAutoDetect === false);
      if (snapshot.killSwitches?.localH3Install === false) cancelLocalH3(providers);
      if (snapshot.killSwitches?.openSkydive === false) {
        voiceWork.abort(); voiceWork = new AbortController();
        void stopLocalModelProcesses().catch(() => console.warn('Could not stop local voice models'));
      }
    });
    initialPolicy = options.initialProxy ? waitForProxyOrAbort(options.initialProxy, http.signal).then(startPolicy) : startPolicy();
    const policyReady = Promise.resolve(initialPolicy).then(() => { initialPolicy = undefined; });
    if (shouldWriteRuntimeState) {
      const desktopAppPath = process.env.OPENTV_DESKTOP_APP_PATH?.trim() || undefined;
      await writeRuntimeState(
        {
          pid: process.pid, port: actualPort, host: targetHost, origin: currentBaseUrl,
          mcpUrl: `${currentBaseUrl}/mcp`,
          projectsDir: store.projectsRoot, version: OPENTV_INSTALLER_APP_VERSION,
          startedAt: new Date().toISOString(),
          desktop, instance, apiToken, mcpToken, mcpProfile: mcpToken ? sessionProfile(undefined, env) : undefined,
          managedBy: desktopApp ? 'desktop-sidecar' : 'server',
          ...(desktopAppPath ? { desktopAppPath } : {}),
        },
        runtimeStatePath,
      ).catch(() => console.warn('Cannot publish private Studio runtime state'));
      startupMcpReady = policyReady.then(() => syncStartupIntegrations({
        ...mcpHostOptions(),
        endpoint: localMcpUrl(targetHost, actualPort), desktopAppPath, tracker, autoDetect, signal: http.signal,
      })).then(result => {
        ({ connected: newMcpHosts, failed: failedMcpHosts } = result);
      });
    }
    if (desktopApp) void maintenance.start().catch(() => console.warn('Startup maintenance incomplete'));
    return { port: actualPort, url: currentBaseUrl };
  };

  const stopMonitor = desktopApp ? monitorDesktopStalls(diagnosticsRecorder) : undefined;
  const stopHeap = desktopApp ? monitorHeap(tracker) : undefined;
  const drain = async (): Promise<void> => {
    const deadline = performance.now() + 3000;
    // Agent shutdown cancels turns locally without new loopback MCP calls.
    const stopped = http.close();
    stopMonitor?.();
    stopHeap?.();
    const closeWatcher = Promise.all([maintenance.drain(), stopped]).finally(() => watcher.closeAll());
    cancelLocalH3(providers);
    const clearState = shouldWriteRuntimeState && clearRuntimeStateIfOwned(process.pid, runtimeStatePath).catch(() => undefined);
    const results = await Promise.allSettled([closeWatcher, clearState, cancelPendingLogin(), runtime?.close(), stopLocalModelProcesses(),
      children.close(), remake.close(), jobs.close(stopped), agentRuntime.close(), waitForStartupMcpReady(startupMcpReady)]);
    await providers.drainWrites();
    await tracker.shutdown(Math.max(1, Math.ceil(deadline - performance.now())));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  };
  const close = () => closeTask ??= drain();

  return {
    app,
    server,
    apiToken,
    get port() {
      return actualPort;
    },
    host,
    get url() {
      return currentBaseUrl;
    },
    store,
    templateStore,
    skillStore,
    providers,
    executor,
    agentRuntime,
    watcher,
    tracker,
    listen,
    close,
  };
}

export async function startServer(options: ServerOptions = {}): Promise<OpenTvServerHandle> {
  const handle = await createServer({
    ...options,
    writeRuntimeState: options.writeRuntimeState ?? true,
  });
  await handle.listen(options.port, options.host);
  return handle;
}

const entryArg = process.argv[1];
if (entryArg && path.resolve(entryArg) === path.resolve(__filename)) {
  const desktop = prepareDesktopEnvironment(process.env);
  const initialProxy = installDesktopNetwork(process);
  monitorDesktopFaults();
  const env = process.env;
  const embedded = env.OPENTV_HOST === 'dsh' && !desktop;
  // A DSH panel does not own the desktop's discovery file or installed hosts.
  const starting = startServer({ initialProxy, writeRuntimeState: !embedded });
  const desktopShutdown = desktop
    ? watchDesktopParent(async () => (await starting).close(), () => {
      void starting.then(handle => handle.watcher.refresh(), () => {});
    }) : undefined;
  starting
    .then((handle) => {
      console.log(`OpenTV server listening on ${handle.url}`);
      let closing = false;
      const shutdown = desktopShutdown ?? (async () => {
        if (closing) return;
        closing = true;
        await handle.close();
        process.exit(0);
      });
      if (desktopShutdown && process.connected) {
        process.on('message', message => { void desktopRequest(handle.port, message, handle.apiToken); });
      }
      if (desktopShutdown) announceDesktopReady(handle.url, desktopShutdown, handle.apiToken);
      else if (embedded) announceEmbeddedReady(env, handle.url);
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch(async (err) => {
      await desktopFault('startup_failed', err);
      console.error('Failed to start OpenTV server:', err);
      process.exit(1);
    });
}
