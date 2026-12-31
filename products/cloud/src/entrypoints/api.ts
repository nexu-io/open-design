import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { serveStudioManifest } from './flow-capabilities.ts';
import { installStudioShell, stripBridgeDeclarations } from './studio-shell.ts';
import { STATIC_MIME_TYPES } from './static-mime-types.ts';
import { healthPaths } from '../../gateway/health-paths.ts';
import { accountPaths, modelPaths, phaseOneCallPath } from '../../gateway/account-paths.ts';
import {
  admitWorkspaceMediaGeneration,
  cancelWorkspaceMediaJob,
  findWorkspaceMediaRequest,
  requireMediaRequestId,
  resumeWorkspaceMediaJob,
  retrySaveWorkspaceMediaJob,
} from './media-job-lifecycle.ts';
import type { MediaWorkbenchRoute } from '../../shared/media-workbench.ts';
import { dramaAdSdkProduct, mediaSdkProduct, mediaWorkbenchRoute } from './media-workbench.ts';
import { mediaGenerationIdentity, splitCloudModelIdentity } from './media-job-request.ts';
import { serializeJob, serializeListedJob } from './media-job-response.ts';
import { sanitizeTelemetryIdentifier } from '../services/media-job-telemetry.ts';
import { createPageRollout } from './legacy-page-rollout.ts';
import { registerLegacyPageRedirects } from './legacy-redirect-routes.ts';
import { buildCompressedStaticResponse, encodeHtmlResponsePayload } from './static-compression.ts';
import { cloudDesignStudioEnabled, computeEnabledCloudFeatures, externalOpenDesignConfigured, isolatedPreviewOrigin, normalizeHostForOrigin, resolveApiCorsAllowedOrigins, resolveIncomingRequestHost } from './api-origins.ts';
import { runCloudScenario, registerScenarioBundleRoutes } from './cloud-scenarios.ts';
import { createCloudLibraryBridge, createDelegatedScenarioStores, type CloudLibraryBridge } from '../services/cloud-scenario-bridge.ts';
import { resolveCloudBridgePilotSession } from './channels-odi-wiring.ts';
export { mapScenarioErrorToCloudError } from './cloud-scenarios.ts';
export { cloudDesignStudioEnabled, isolatedPreviewOrigin, resolveApiCorsAllowedOrigins };
import { createTrailerDispatch, startTrailerCleanup } from '../services/trailer-dispatch.ts';
import { createTrailerBroker, type ScopedRecording } from '../services/trailer-broker.ts';
import { pgTrailerJournal } from '../services/trailer-journal.ts';
import { TRAILER_ENDPOINT } from '../contracts/trailer-recording.ts';
import { DESIGN_RUNNER_PATH } from '../../shared/design-preview-runner.ts';
import { designPreviewRunner } from '../routes/design-preview-runner.ts';
import { HTML_PASTE_PREVIEW_PATH } from '../../shared/html-paste-preview.ts';
import { htmlPastePreview } from '../routes/html-community/paste-preview.ts';
import { motionGuidePreview } from '../routes/motion-guide-preview.ts';
import { connectReplayStore, installGameBoundary } from '../auth/game-test/boundary.ts';
import { serveDesignCatalog } from '../../shared/design-catalog-http.ts';
import { createRoutePreloadManifestLoader, renderRoutePreloadHints, routePreloadKeyForPath } from './route-preloads.ts';
import { mountOpentvStaticApp } from '../opentv/static-app.ts';
import { configuredMergedSiteBase, mergedSiteAmrSignoutMeta, mergedSiteOrigins, renderMergedSiteDocument, resolveMergedSiteBase } from '../infra/merged-site.ts';
import { installMergedSite, mergedSiteBridgeRequest, studioDocumentOrigin } from './merged-site-middleware.ts';
import { mountLegacyHostHandoff } from '../auth/legacy-host-handoff.ts';
import { stopPilotSessionsOnLogout } from '../auth/session-lineage.ts';
import { localizeStudioDocument } from './studio-document-metadata.ts';
import { LocalPublishApprovalStore, PublishApprovals, publishApprovalPath, type PublishApprovalStore } from '../../shared/publish-approval.ts';
import { publishApprovalRoutes } from '../routes/publish-approval.ts';
import { parseWebMcpTrackingReport } from '../routes/webmcp-tracking.ts';
import { RedisPublishApprovalStore } from '../services/publish-approval.ts';
import { set3dSpendBudgetStore } from '../../shared/spend-3d-budget.ts';
import { RedisSpend3dBudgetStore } from '../services/spend-3d-budget-store.ts';
import { pickGameTrials } from '../../gateway/game-trial-feed.ts';
import { CatalogUnavailableError, configureModelCatalogCursorSecret, readBuiltInKitPreview, searchModels } from '../../gateway/model-catalog-search.ts';
import { SIGNUP_RESTRICTED } from '../services/signup-restriction.ts';
import { resolveMediaSignupGrant } from '../services/media-signup-grant.ts';
import { signupGrantUpgradeUrl } from '../../shared/signup-grant.ts';
import { isGameTrialRequest } from '../../shared/game-trial-request.ts';
import { registerPrismVisualRoute } from '../routes/prism-visual.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import { projectSourceReadUrl } from '../../shared/project-source-url.ts';
import { publicToolName } from '../../shared/public-names.mjs';
import { formatFileVersion } from '../studio/etag.ts';
import {
  assertNoActiveMotionAgentTurn,
  PROJECT_AGENT_ACTIVE_MESSAGE,
  PROJECT_AGENT_ACTIVE_RENAME_MESSAGE,
} from '../studio/agent-turn-lock.ts';
import { isPhase1MotionWriteTool, phase1MotionWriteProjectId } from '../../shared/phase1-motion-write-tools.ts';
import { createImageUpload, imageUploadPath } from '../mcp/image-upload.ts';
import { readMcpProjectFile, type ProjectFileQuery } from '../mcp/project-file-read.ts';
import {
  createCloudTracking,
  resolveCloudTrackingAppCommit,
  type CloudTrackingHandle,
  type CloudTrackingOptions,
} from '../cloud-tracking.ts';
import {
  forwardCloudBridgeExportFinished,
  forwardCloudBridgeGenerationFinished,
} from '../services/cloud-bridge-tracking-hooks.ts';
import { CatalogFilmstripAutoBakeDispatcher, InMemoryCatalogFilmstripBakeState, RedisCatalogFilmstripBakeState, type CatalogFilmstripBakeStatePort } from '../services/catalog-filmstrip-autobake.ts';
import { PrismMotionCatalog } from '../services/prism-motion-catalog.ts';
import { createApiSocialCatalog, createSocialMcpCatalogPorts, mountSocialTemplateRoutes, type PrismSocialCatalog } from '../services/social-catalog-wiring.ts';
import { commitCaptionCommand } from '../mcp/caption-mutations.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { CloudBridgeRequestHandler, SaveChatUpload } from '../contracts/cloud-bridge-request.ts';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HeadBucketCommand } from '@aws-sdk/client-s3';
import { apiHttpServerOptions } from './api-http-options.ts';
import { serve, type HttpBindings, type ServerType } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Redis } from 'ioredis';
import {
  catalogEntry,
  catalogPoster,
  catalogShowcase,
  catalogStyleCover,
  readBrandCatalog,
} from '../../gateway/brand-catalog.ts';
import { publicDesignFiles, resolveDesignSystemFile } from '../../packages/design-system/index.js';
import { injectRuntimeConfigIntoHtml } from '../../packages/observability/config.ts';
import { studioWebObservability } from '../infra/web-sentry-build.ts';
import { isEditorDraftLostContext } from '../../shared/editor-stability.ts';
import { injectTrackingRuntimeConfigIntoHtml } from '../../shared/tracking-runtime-config.ts';
import { studioScriptHashes } from './studio-script-hashes.ts';
import { runtimeProductTag } from '../../shared/product-identity.ts';
import { detectRequestCountry, injectRuntimeCountry } from '../../shared/runtime-country.ts';
import { commitProjectEdit } from '../services/project-edit.ts';
import type { CanvasFit, CanvasRatio } from '../../shared/composition-canvas.ts';
import type { AudioKind } from '../../shared/audio-kind.ts';
import {
  buildCloudIntegrationInfo,
  externalAgentUnavailable,
  hostedOpenGameTools,
  supportsHostedMediaMcp,
  integrationConfig,
  integrationHost,
} from '../../shared/integration.ts';
import { loadLibrarySkills, skillNextStep } from '../../shared/library-skill-catalog.ts';
import { motionAttachmentCatalog, type MotionAttachmentCatalogSource } from '../services/motion-attachment-catalog.ts';
import { htmlPublishTool } from '../../shared/html-community-mcp.ts';
import { cloudPhase1Tools, cloudPhase1McpCapabilities } from '../../shared/cloud-phase1-tools.ts';
import { MAX_GENERATION_PROMPT_LENGTH } from '../../shared/asset-limits.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { resolveGenerationCatalog } from './media-generation-catalog.ts';
import { assertQuotableAudioToggle, quoteMediaGeneration, quoteUnavailable } from '../services/media-quote.ts';
import { buildCapabilityParameters, checkCapabilityGenerateInput, findCapability } from '../../shared/capability-registry.ts';
import { cloudProjectArchiveDownloadInstructions } from '../../shared/project-archive.ts';
import { isUuid } from '../../shared/project-validation.ts';
import { loadCaptionSourceOperations } from '../../shared/transcript-captions.ts';
import {
  buildCloudBalanceLowGuidance,
  clearMediaBalanceCircuit,
  isMediaBalanceCircuitOpen,
  setMediaBalanceCircuitRedis,
  tripMediaBalanceCircuit,
  type MediaBalanceCircuitRedis,
} from '../services/media-balance-circuit.ts';
import {
  mcpRecoveryReporterFromConfig,
  type McpRecoveryRedis,
  type McpRecoveryReporter,
} from '../services/mcp-recovery-reporter.ts';
import { runMediaGenerationPreflight } from '../services/media-preflight-guidance.ts';
import { VERSION } from '../../shared/version.ts';
import { createStarsHandler, redisStarsCache } from '../services/github-stars.ts';
import type { StarsCache } from '../../shared/github-stars.ts';
import { editorProjectIdFromPath, isEditorSpaPath, isNotFoundSpaPath } from '../../shared/spa-routes.ts';
import {
  providerSettingsPreview,
  sessionPath,
  templateLibraryPreview,
} from '../../shared/workspace-url.ts';
import { CLOUD_P1_FEATURES } from '../../shared/cloud-features.ts';
import { createCloudBridgeMotionBindings } from '../services/motion-deliverables.ts';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import { communityGames } from '../../shared/community-games.ts';
import { PublicGameCatalog } from '../routes/games/public-catalog.ts';
import { cloudPrismGameCacheDir, isGamePublicationId, prismGameCover, setPrismPublicationIndex } from '../../shared/prism-game-templates.ts';
import {
  isPrismGameObjectStoreEnabled,
  resolveCloudPrismCover,
  setPrismGameObjectStore,
  setPrismGamePublicationObserver,
  type PrismGameObjectStore,
} from '../../shared/prism-game-cloud-store.ts';
import { createStoragePrismGameObjectStore } from '../services/prism-game-s3-store.ts';
import { RedisPrismPublicationIndex } from '../services/prism-publication-index.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  OidcService,
  amrIdentityClientFromAppConfig,
  buildOAuth21Config,
  createAuthMiddleware,
  createAuthRoutes,
  createDevTenantProvisioner,
  createPgAuthStore,
  createRedisAuthCache,
  getAuthContext,
  oidcConfigFromAppConfig,
  readBrowserSessionToken,
  requireScope,
  type AuthEnv,
  type AuthKeyValueCache,
  type AuthMiddlewareDeps,
  type AuthStore,
} from '../auth/index.ts';
import {
  amrPilotAuthFromConfig,
  amrPilotIdentitySchema,
  type AmrPilotAuthClient,
  type AmrPilotSession,
} from '../auth/amr-pilot-auth.ts';
import {
  amrPilotPatCacheKey,
  amrPilotPatSessionKey,
  DEFAULT_PAT_AMR_PILOT_TTL_SEC,
  isMutatingMethod,
  parseCookies,
} from '../auth/session.ts';
import { htmlProbe } from '../auth/journey.ts';
import { intersectScopesWithRole, timingSafeStringEqual } from '../auth/store.ts';
import { PILOT_TURN_SCOPES, optionalBrowserAuth, preventAuthStorage, resolveOptionalTrackingAuth } from '../auth/middleware.ts';
import { trackingTurnRuns, trackingWorks, workFeedback } from '../db/schema/tracking-v2.ts';
import {
  exportContractEnumsDimension,
  exportInternalPrincipalsDimension,
  exportSharesDimension,
  exportWorksDimension,
  parseDimensionPaginationQuery,
} from '../services/tracking-dimensions.ts';
import { pilotDeliveryReport } from '../services/pilot-delivery-report.ts';
import { reconcileLostCloudTasks, resolveTurnLostTimeoutMs } from '../services/tracking-reconciliation.ts';
import {
  LocalFsColdArchiveBackend,
  StoragePortColdArchiveBackend,
  TurnColdArchiveService,
} from '../services/turn-cold-archive.ts';
import {
  enrichTurnArchiveRecordsForLabeling,
  runOfflineTurnLabelingBatch,
} from '../services/turn-labeler.ts';
import { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import {
  resolveCloudProjectMediaAttribution,
  resolveMediaGenerateTrackingAttribution,
  type MediaProjectAttribution,
} from '../services/media-tracking-attribution.ts';
import type {
  CloudTrackingBridgeActor,
  CloudTrackingBridgeHooks,
} from '../../shared/cloud-tracking-bridge.ts';
import {
  V2_COOKIE_NAMES,
  V2_FEEDBACK_ACTIONS,
  V2_FEEDBACK_RATINGS,
  V2_FEEDBACK_REASON_TAGS,
  V2_FEEDBACK_SCENES,
  V2_HEADER_NAMES,
} from '../../tracking/v2/enums.ts';
import type {
  V2Caller,
  V2FeedbackAction,
  V2FeedbackRating,
  V2FeedbackReasonTag,
  V2FeedbackScene,
} from '../../tracking/v2/enums.ts';
import {
  appendLocalAgentUtm,
  canonicalV2TurnId,
  normalizeClientApp,
  normalizeStudio,
  normalizeWorkType,
  sanitizeV2EntityId,
  sanitizeV2ShortText,
  type LocalAgentUtmContent,
  type LocalAgentUtmOptions,
} from '../../tracking/v2/contract.ts';
import { createPilotTurnTokenIssuer, type PilotTurnTokenIssuer } from '../auth/pilot-turn-grants.ts';
import { buildCompletedCutoverStatus, respondCompletedCutoverStatus } from '../infra/cutover.ts';
import { CUTOVER_GENERATION_HEADER } from '../../shared/cutover-status.ts';
import {
  PREVIEW_TOKEN_QUERY_PARAM,
  buildPreviewAuthContext,
  extractPreviewToken,
  previewAssetBase,
  resolvePreviewTokenSecret,
  signPreviewToken,
  verifyPreviewToken,
} from '../auth/preview-token.ts';
import { extractGamePreviewToken } from '../auth/game-preview-token.ts';
import { type PilotTurnClaims } from '../auth/pilot-turn-token.ts';
import { GameCommunityService } from '../services/game-community.ts';
import { createFeedbackStore, createUserFeedbackRoutes } from '../routes/user-feedback.ts';
import {
  applyHtmlCommunitySeoToDocument,
  createHtmlCommunityRuntime,
  mountHtmlCommunityApiRoutes,
  mountHtmlCommunityShareRoutes,
  resolveHtmlCommunityLegacyRedirect,
} from '../routes/html-community/mount.ts';
import { reviewerPreviewRoutes } from '../routes/html-community/reviewer-preview.ts';
import { reviewPath, type ReviewTarget } from '../services/html-community/reviewer-preview.ts';
import { modelPreviewExcludedOrigins, modelPreviewTickets, type ReadModelFile } from '../routes/games/model-preview.ts';
import { createGamesRouter } from '../routes/games/index.ts';
import {
  GameInteractionService,
  PgGameInteractionStore,
  type GameInteractionStore,
} from '../services/game-interaction-service.ts';
import {
  BuiltinTemplateGameSource,
  createGameTemplateRootResolver,
  GamePlayService,
} from '../services/game-play-service.ts';
import type {
  GamePlayContentSource,
  GameProjectReadPort,
  GameShareSnapshotPort,
  GameTemplateCatalogPort,
} from '../services/game-ports.ts';
import { GameBundleFiles } from '../services/game-bundle-files.ts';
import { DesignWebPublishService } from '../services/design-web-publish.ts';
import { createDesignSourceLoader } from '../services/design-share-source.ts';
import { MotionWebPublishService } from '../services/motion-web-publish.ts';
import { MotionShareStorage } from '../services/motion-share-storage.ts';
import { createMotionSourceLoader } from '../services/motion-share-source.ts';
import { GameWebPublishService } from '../services/game-web-publish.ts';
import {
  createPgPilotTurnStores,
  findActiveMotionAgentTurn,
  PROCESS_TURN_HOLDER,
  type ActiveProjectAgentTurn,
} from '../services/agent-turns.ts';
import { createPgConversationStores } from '../services/agent-conversations.ts';
import { createPgChatProjectStores } from '../services/agent-chat-projects.ts';
import {
  createRedisSuperAgentCluster,
  type SuperAgentClusterEventBus,
  type SuperAgentClusterRedisHash,
} from '../services/super-agent-cluster.ts';
import type { SuperAgentCluster } from '../contracts/super-agent-cluster.ts';
import { createPgGameStores } from '../services/game-stores.ts';
import { createPgDesignRecords } from '../services/design-stores.ts';
import { OpenDesignHttpClient, type RemoteDesignStores } from '../services/opendesign-http-client.ts';
import type { DesignRecordsByOwner } from '../contracts/design-store.ts';
import { createInternalSessionRoutes } from '../routes/internal-session.ts';
import { createPgScenarioStores } from '../services/scenario-stores.ts';
import type { ScenarioStoresByOwner } from '../contracts/scenario-store.ts';
import { DESIGN_PREVIEW_PATH_RE, designPreviewBase, signDesignPreviewToken, verifyDesignPreviewToken } from '../auth/design-preview-token.ts';
import { createPgGameTrailerStores } from '../services/game-trailer-store.ts';
import type { GameReadersByOwner } from '../contracts/game-store.ts';
import { diskGameRecords } from '../services/disk-game-records.ts';
import { WechatCredentialCipher } from '../services/wechat-credentials.ts';
import { WechatCloudPublishService } from '../services/wechat-cloud-publish.ts';
import { WechatPublishStore } from '../services/wechat-publish-store.ts';
import { wechatPublishRoutes } from '../routes/games/wechat-publish.ts';
import { pgGamePublications, type GamePublicationStore } from '../services/game-publication-store.ts';
import { fleetRetireWorkspace } from '../../gateway/cloud/shelf/retire.ts';
import { createChannelsAndOdiWiring, type ChannelsOdiApiDeps, type ChannelsOdiApiServices, type CloudChannelBridgePort } from './channels-odi-wiring.ts';
import {
  DEFAULT_GAME_RUNTIME_TRACERT_UPSTREAM,
  GAME_RUNTIME_ANALYTICS_RELAY_PATH,
  gameRequestContext,
  publicPreviewRoutes,
  tracertRelayRoutes,
  webPublicationRoutes,
} from '../routes/games/publication.ts';
import {
  gameShareShellRoutes,
  resolveGameShareShellBaseUrl,
} from '../routes/games/share-shell.ts';
import {
  CatalogGameTemplateSearchPort,
  CloudUserGameProjectReadPort,
  GameSearchService,
} from '../services/game-search-service.ts';
import { ShelfGameSource } from '../services/shelf-game-source.ts';
import { createExternalGameTool, type CreateOwnedGame, type ExternalGameProjectTool } from '../services/external-game-projects.ts';
import { createExternalDesignTool } from '../services/external-design-projects.ts';
import { gameShelf, type ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import {
  guestPilotDirectory,
  warmCloudModels,
} from '../../gateway/cloud/pilot/models.ts';
import { ShelfLibraryFileStore, type LibraryFileStore } from '../services/shelf-asset-store.ts';
import { resolveQueuedCapPerWorkspace } from '../workers/media-queue-policy.ts';
import { runProjectLint } from '../studio/engine/lint-runner.ts';
import { getProjectLint } from '../studio/engine/project-lint-cache.ts';
import { PREVIEW_BRIDGE_ASSET_RE, PREVIEW_BRIDGE_PATH } from '../studio/engine/preview-bridge.ts';
import { BROWSER_EXPORT_VENDOR_PATH } from '../studio/routes/preview.ts';
import { isAssetLease, renewAssetLease, resolveAssetWorkspace } from '../auth/preview-asset-lease.ts';
import {
  assertWorkspaceWritable,
  hasMinRole,
  hasScope,
  isWorkspaceWritable,
  requireProgrammaticEdit,
  resolveAuthClientAppRaw,
  type AuthContext,
} from '../contracts/auth.ts';
import { apiErrorResponse } from './api-error-response.ts';
import { CloudError, featureDeferredP2, isCloudError } from '../contracts/errors.ts';
import type { PilotTurnStores } from '../contracts/pilot-turns.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { RenderExportPayloadMap } from '../contracts/jobs.ts';
import { createDbHandle, type Database, type DbHandle } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import { projects } from '../db/schema/projects.ts';
import { cloudDataRoot, gamePlayOrigins, getConfig, isCloudBridgeEnabled, isProductionCloudConfig, type AppConfig } from '../infra/config.ts';
import type { NodeLensClient } from '@powerformer/lens/node';
import { createLogger, sanitizeLogErrorMessage, type CreateLoggerOptions, type Logger } from '../infra/logger.ts';
import {
  createCloudNodeLens,
  createIdentityFetch,
  lensLogContextProvider,
  lensRequestContextProvider,
} from '../infra/node-lens.ts';
import { registerGameRequestContextBridge } from '../../gateway/cloud/shelf/request-context.ts';
import { WindowedRateLimiter, resolveTrustedClientIp, type RateLimitConsumer } from '../infra/request-rate-limit.ts';
import { cspReportRoutes, STUDIO_CSP_REPORT_PATH, type CspReportEnv } from '../routes/csp-report.ts';
import { embeddedAuthConfigured } from '../auth/embedded-auth.ts';
import { amrSessionSyncFrameOrigin } from '../auth/amr-session-sync.ts';
import { gameTrailerRecordJobId, QueueService } from '../infra/queues.ts';
import { readAssetPreviews, type AssetReadPreviewDeps } from '../services/asset-read-previews.ts';
import {
  METRICS_CONTENT_TYPE,
  beginHttpInFlight,
  elapsedSecondsSince,
  initBrowserStabilitySignals,
  initMotionExportMetrics,
  isBrowserStabilitySignal,
  isMetricsScrapeAuthorized,
  isSyntheticTraffic,
  normalizeHttpRouteLabel,
  normalizeMotionExportCancelReason,
  normalizeProductLabel,
  observeDependencyOp,
  recordBrowserStabilitySignal,
  recordHttpRequest,
  renderPrometheusMetrics,
  resolveMcpCallerSource,
} from '../observability/metrics.ts';
import { createPilotSkillBundleRoute } from '../mcp/skill-bundle-route.ts';
import { startPilotSkillBundleRuntime, type PilotSkillBundleStore } from '../services/pilot-skill-bundle-store.ts';
import { relocateFontCacheToDataDir, startScratchDiskMonitor } from '../observability/scratch-disk.ts';
import {
  workspaceCatalogChannel,
  HotTextCache,
  RateLimiter,
  RedisEventBus,
  createRedisClient,
} from '../infra/redis.ts';
import { startReviewSync } from '../workers/html-review-sync.ts';
import type { CreateReviewerPreviewUrl } from '../services/html-community/review-card.ts';
import { sliceBufferByRange } from '../infra/byte-range.ts';
import { ShutdownCoordinator, closeHttpServerWithDrain, retireDrainingSockets } from '../infra/shutdown.ts';
import { StorageService } from '../infra/storage.ts';
import { parseStudioCspExtraFrameOrigins } from '../infra/studio-csp.ts';
import { applyIsolatedPreviewHeaders, buildStudioDocumentSecurityHeaders, normalizeCspOrigin, oneTapGuestProbeMeta, studioDocumentPolicies, hostedPopupMeta, hostedPopupOrigin } from './studio-document-headers.ts';
import { createStudioAssetFallback } from './studio-asset-fallback.ts';
import { missingStudioBuildAssetResponse } from './studio-build-assets.ts';
export { buildStudioDocumentSecurityHeaders };
import {
  CloudImportAssetsService,
  InMemoryMcpSessionStore,
  McpToolDispatcher,
  RedisMcpSessionStore,
  createHttpPilotTvPort,
  createMcpHttpRoutes,
  createPgImportAssetsStore,
  type McpDomainPorts,
  type McpEventBusPort,
  type McpSessionStore,
  type McpToolCallMeta,
} from '../mcp/index.ts';
import { createAccountRoutes } from '../routes/account.ts';
import { matchesIfNoneMatch, resolveSafeSubpath } from './api-static-helpers.ts';
import { createLibraryUsageRoutes } from '../routes/library-usage.ts';
import { createLibraryQuotaGuard, settleLibraryQuotaReservation } from '../services/library-quota-ledger.ts';
/** The cloud game calls of a Pilot turn, as the MCP dispatcher makes them; kept here so the strict cloud type check
 * does not follow the bridge into `gateway/`. */
type PilotGamesPort = NonNullable<McpDomainPorts['pilotGames']>;
type CloudGameToolCall = Parameters<PilotGamesPort['callGameTool']>[1];
type CloudGameCreateCall = Parameters<PilotGamesPort['createGame']>[1];
type CloudDesignCreateCall = Parameters<NonNullable<PilotGamesPort['createDesign']>>[1];
import { createArchivesRouter, emitMotionArchiveExportFinished } from '../routes/archives.ts';
import { mountCloudBridgeRoutes } from '../routes/cloud-bridge.ts';
import { mountAssetRoutes } from '../routes/assets.ts';
import { mountMediaThreadRoutes } from '../routes/media-threads.ts';
import { injectServerProductLibraryMeta, mountStudioProductRoutes } from '../routes/studio-products.ts';
import { mountWorkflowAppsApi } from '../services/workflow-app-runtime.ts';
import { createCatalogRoutes } from '../routes/catalog.ts';
import { createExportRoutes } from '../routes/exports.ts';
import { createModelRoutes, type MediaJobPort, type MediaJobSubmissionContext } from '../routes/models.ts';
import { createOnboardingRoutes } from '../routes/onboarding.ts';
import { renderCloudInstallGuide } from '../services/cloud-onboarding.ts';
import { createProjectsRouter } from '../routes/projects.ts';
import { createSessionsRouter } from '../routes/sessions.ts';
import { AssetLibraryService } from '../services/asset-library-service.ts';
import {
  createPresenceService,
  sanitizePresenceFilePath,
  type PresenceProjectKind,
  type PresenceService,
} from '../services/presence-service.ts';
import { AssetNamesService } from '../services/asset-names-service.ts';
import { CatalogService } from '../services/catalog-service.ts';
import { ExportService, type ExportJobRecord, type StartExportOptions } from '../services/export-service.ts';
import {
  createPlatformModelGateway,
  gatewayCallContextFromAuth,
  hasSpendableWalletBalance,
  isWalletBalanceDepleted,
  type PlatformModelGateway,
} from '../services/model-gateway.ts';
import { bindCloudBridgeMediaObserver, delegatedCloudBridgeMediaObserver, type CloudBridgeMediaObserver } from '../services/cloud-media-observer.ts';
import { ProjectArchiveService } from '../services/project-archive-service.ts';
import { createOrCloneProject } from '../services/project-creation.ts';
import {
  ProjectFilesService,
  normalizeSafeProjectPath,
  loadProjectOrThrow,
  type HotTextCachePort,
  type ProjectFileOp,
} from '../services/project-files-service.ts';
import { VersionHistoryService } from '../services/version-history-service.ts';
import { WelcomeBootstrapService } from '../services/welcome-bootstrap.ts';
import { WorkRoundsService } from '../services/work-rounds-service.ts';
import { WorkspaceService, type CreateProjectInput } from '../services/workspace-service.ts';
import {
  createDisklessStudioApp,
  type DisklessStudioDeps,
  type StudioEventBusPort,
  type StudioQueuesPort,
} from '../studio/index.ts';

const DEFAULT_RUNTIME_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WELCOME_CACHE_LIMIT = 10_000;
const PREVIEW_PROJECT_PATH_RE = /^\/api\/projects\/([^/]+)\/preview(?:\/.*)?$/;
const PREVIEW_GAME_PLAY_PATH_RE = /^\/(?:motion-api|cloud-api)\/games\/([^/]+)\/play(?:\/.*)?$/;
const PREVIEW_FONT_VIEWER_ID = '00000000-0000-4000-8000-000000000000';


export type ApiQueuesPort = StudioQueuesPort &
  Pick<QueueService, 'enqueueMediaIngest' | 'enqueueMediaGenerate' | 'enqueueRenderExport' | 'renderExport' | 'waitForMediaIngestJob' | 'removeFinishedMediaIngestJob'>;

export type ApiEventBusPort = StudioEventBusPort &
  McpEventBusPort & {
    checkHealth?: () => Promise<boolean>;
  };

/** Shape of `gateway/cloud-bridge.ts`; declared here so the strict cloud type check never loads it. */
interface CloudBridge extends CloudBridgeRequestHandler, CloudChannelBridgePort {
  saveChatUpload: SaveChatUpload;
  createOwnedGame: CreateOwnedGame;
  refreshGameDelivery(
    owner: CloudDataOwner,
    gameId: string,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<void>;
  importGameProp(owner: CloudDataOwner, gameId: string, catalogId: unknown, palette?: unknown): Promise<Record<string, unknown>>;
  customizeGame(owner: CloudDataOwner, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  getShelfBinding(owner: CloudDataOwner, gameId: string): Promise<string | undefined>;
  serveTrailerMedia(owner: CloudDataOwner, gameId: string, request: Request): Promise<Response>;
  readModelFile: ReadModelFile;
  /**
   * A file of a person's design project as the isolated preview origin serves it (OPEND-6489): the current file, or
   * the one of version `?version=`, with the preview headers. Throws an Error with numeric `status` on failure.
   */
  previewDesignFile(owner: CloudDataOwner, projectId: string, filePath: string, params: URLSearchParams): Promise<{ body: Buffer; headers: Record<string, string> }>;
  stopPilotSession(sessionKey: string): Promise<void>;
  /** True while the Pilot turn the token names is still running for that chat and game; 503 while shutting down. */
  isPilotTurnActive(claims: PilotTurnClaims): Promise<boolean>;
  /** Stops the Pilot turn the token names while it still runs; the conversation shows `reason`. */
  stopPilotTurn(claims: PilotTurnClaims, reason: string): Promise<void>;
  /**
   * Runs one game tool against the Shelf revision Pilot committed, for a game the conversation's project table mounts.
   * Throws an Error with numeric `status` on failure.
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
  ): Promise<unknown>;
  /** Creates a design project for the turn's conversation and mounts it into its Pilot session (OPEND-6489). */
  createDesign(
    claims: PilotTurnClaims,
    call: CloudDesignCreateCall,
    trackingActor?: CloudTrackingBridgeActor,
  ): Promise<unknown>;
  /** Returns the owner's cloud DesignProjects instance when Design Studio storage is enabled. */
  designProjectsFor?(owner: CloudDataOwner): Promise<unknown | null>;
  /** Lists the games mounted in the turn's conversation. */
  listGames(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Lists the Design projects mounted in the turn's conversation. */
  listDesigns(claims: PilotTurnClaims, options?: { limit?: number; cursor?: string }): Promise<Record<string, unknown>>;
  /** Returns current Shelf revision metadata for a mounted game. */
  getGameVersions(
    claims: PilotTurnClaims,
    call: Parameters<NonNullable<PilotGamesPort['getGameVersions']>>[1],
  ): Promise<Record<string, unknown>>;
  /** Reads metadata for a design project mounted in the turn's conversation. */
  getDesign(claims: PilotTurnClaims, projectId: string, options?: { syncAgentChange?: boolean }): Promise<Record<string, unknown>>;
  /** Applies a catalog design system directly into a mounted writable Design project in Shelf. */
  applyDesignSystem(
    claims: PilotTurnClaims,
    call: Parameters<NonNullable<PilotGamesPort['applyDesignSystem']>>[1],
  ): Promise<Record<string, unknown>>;
  /** Indexes mounted game assets or a single conversation output in the workspace library. */
  indexGameAssets(
    claims: PilotTurnClaims,
    call: Parameters<NonNullable<PilotGamesPort['indexGameAssets']>>[1],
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
  /** Stops picking up other servers' conversation turns and ends open event streams; requests are still served. */
  drain(): void;
  /** Refuses further conversation requests and hands running turns over. */
  close(): Promise<void>;
}

/**
 * Registers the HTTP server and the Cloud Bridge for shutdown. Hooks run LIFO: conversation event streams end first
 * so they do not hold the drain open, then requests already in flight complete, and only then does the bridge
 * refuse conversation requests and hand running turns over. Closing the bridge first answered requests caught
 * mid-flight by SIGTERM with 503 during a rolling deploy (OPEND-6399).
 */
export function registerHttpShutdown(
  shutdown: Pick<ShutdownCoordinator, 'register'>,
  closeServer: () => Promise<void>,
  bridge?: () => Promise<Pick<CloudBridge, 'drain' | 'close'>>,
): void {
  if (bridge) shutdown.register('cloud-bridge', async () => (await bridge()).close());
  shutdown.register('http-server', closeServer);
  if (bridge) shutdown.register('cloud-bridge-drain', async () => (await bridge()).drain());
}
/** What a cloud trailer uses of the api (OPEND-6533); mirrors `CloudTrailerServices` in `gateway/cloud/game-trailer.ts`. */
interface CloudTrailerServices {
  scopedRecording?: ScopedRecording;
  storage: StoragePort;
  enqueueRecord(payload: RenderExportPayloadMap['game_trailer_record']): Promise<void>;
  recordJobState(runId: string): Promise<'pending' | 'completed' | 'failed' | 'missing'>;
  createProject(ctx: AuthContext, input: CreateProjectInput): Promise<{ projectId: string }>;
  startExport(ctx: AuthContext, projectId: string, options: StartExportOptions): Promise<{ job: Pick<ExportJobRecord, 'id'> }>;
  getExport(ctx: AuthContext, jobId: string): Promise<Pick<ExportJobRecord, 'state' | 's3Key' | 'errorMessage'>>;
  authContext(owner: { workspaceId: string; userId: string }): AuthContext;
  subscribe(channel: string, onEvent: (event: unknown) => void): Promise<() => Promise<void>>;
  readonly runtimeRoot: string;
}
interface CloudBridgeModule {
  createCloudBridge(options: {
    dataDir: string;
    publicOrigin: string;
    amrPilotAuth?: AmrPilotAuthClient;
    pilotTurnTokens?: PilotTurnTokenIssuer;
    pilotSession?: (sessionKey: string, owner?: CloudDataOwner) => AmrPilotSession;
    pilotTurnLimitMs?: number;
    turns?: PilotTurnStores;
    pilotWriteAccess?: (owner: CloudDataOwner) => Promise<boolean>;
    cluster?: SuperAgentCluster;
    designs?: DesignRecordsByOwner;
    remoteDesigns?: (owner: CloudDataOwner) => RemoteDesignStores;
    disableLegacyMotionDesignWrites?: boolean;
    designPreviewBase?: (owner: CloudDataOwner, projectId: string) => string;
    motionCatalog?: {
      skill(id: string): Promise<{ title: string; technique?: string; repository?: string } | null>;
      template(id: string): Promise<{ title: string } | null>;
    };
    resolveMotionDeliverableMeta?: ReturnType<typeof createCloudBridgeMotionBindings>['resolveMotionDeliverableMeta'];
    motionProjects?: ReturnType<typeof createCloudBridgeMotionBindings>['motionProjects'];
    library?: CloudLibraryBridge;
    scenarios?: ScenarioStoresByOwner;
    trackingHooks?: CloudTrackingBridgeHooks;
    resolveTrackingActor?: (owner: CloudDataOwner) => Promise<CloudTrackingBridgeActor | null | undefined>;
    observeMediaTask?: CloudBridgeMediaObserver;
    trailerServices?: CloudTrailerServices;
    rateLimiter?: RateLimitConsumer;
  }): Promise<CloudBridge>;
}

export async function resolveCloudTrackingActorForOwner(
  authStore: Pick<AuthStore, 'findMembership'>,
  owner: CloudDataOwner,
): Promise<CloudTrackingBridgeActor | null> {
  // fail-open: Tracking may omit attribution if membership cannot be verified.
  const membership = await authStore.findMembership(owner.workspaceId, owner.userId).catch(() => null);
  if (!membership) return null;
  return {
    accountId: membership.user.appUserId ?? owner.userId,
    externalWorkspaceId: membership.workspace.externalWorkspaceId ?? null,
    workspaceType: membership.workspace.workspaceType === 'team' ? 'team' : 'personal',
    email: membership.user.email ?? null,
    caller: 'user',
  };
}

let cloudBridge: Promise<CloudBridge> | undefined;

/**
 * The AMR identity of a signed-in browser session, by the hash of its session token. Null once the person signed
 * out or the session expired; `unknown` when the session is active but the auth cache lost its AMR identity, so a
 * cache flush is not taken for a sign-out. Built per request, and by the cloud bridge for turns it picks up
 * (OPEND-6259).
 */
import { amrPilotSession, canUseBrowserPilotSession, resolveCloudPilotWriteAccess } from '../auth/cloud-pilot-session.ts';
export { amrPilotSession, resolveCloudPilotWriteAccess };

/**
 * The AMR identity of a Personal Access Token (`pat:<tokenId>`) owned by a real workspace member.
 * Verifies on every read that PAT auth is enabled, the PAT is unrevoked and unexpired, belongs to an active
 * workspace editor/admin/owner, and carries both `projects:write` and `mcp:tools` effective scopes.
 * Resolves the user's real AMR Pilot identity (`oidcSub`) through `AmrPilotAuthClient`, aligns the Pilot
 * workspace to the active PAT workspace's `externalWorkspaceId`, and caches the identity so plan tiers,
 * model entitlements, and credit limits behave identically to an interactive browser session.
 */
export function amrPilotPatSession(
  tokenId: string,
  authCache: Pick<AuthKeyValueCache, 'get'> & Partial<Pick<AuthKeyValueCache, 'set'>>,
  authStore: Pick<AuthStore, 'findActivePatById' | 'findMembership'>,
  amrPilotAuth?: Pick<AmrPilotAuthClient, 'resolveIdentity'>,
  options?: { patAuthEnabled?: boolean },
): AmrPilotSession {
  return {
    key: amrPilotPatSessionKey(tokenId),
    async readIdentity() {
      if (options?.patAuthEnabled === false) return null;
      const pat = await authStore.findActivePatById(tokenId);
      if (!pat) return null;
      const membership = await authStore.findMembership(pat.workspaceId, pat.userId);
      if (!membership || !hasMinRole(membership, 'editor')) return null;
      const effectiveScopes = intersectScopesWithRole(pat.scopes, membership.role);
      const scopeCtx = { scopes: effectiveScopes };
      if (!hasScope(scopeCtx, 'projects:write') || !hasScope(scopeCtx, 'mcp:tools')) {
        return null;
      }
      const cacheKey = amrPilotPatCacheKey(tokenId);
      const raw = await authCache.get(cacheKey);
      if (raw) return amrPilotIdentitySchema.parse(JSON.parse(raw));
      if (!amrPilotAuth) return 'unknown';
      try {
        const resolved = await amrPilotAuth.resolveIdentity(membership.user.oidcSub);
        const aligned = membership.workspace.externalWorkspaceId
          ? { ...resolved, workspace: membership.workspace.externalWorkspaceId }
          : resolved;
        if (authCache.set) {
          // fail-open: An unsuccessful cache fill does not invalidate the freshly resolved identity.
          await authCache.set(cacheKey, JSON.stringify(aligned), DEFAULT_PAT_AMR_PILOT_TTL_SEC).catch(() => {});
        }
        return aligned;
      } catch (error) {
        if (isCloudError(error) && error.status === 403) return null;
        throw error;
      }
    },
  };
}
/**
 * The asset library of the running api app. The bridge is a process singleton loaded on first use, so the app
 * binds its library here when it is created and the bridge reaches it through this indirection.
 */
let cloudLibraryIndexer: AssetLibraryService | undefined;
let cloudScenarioStores: ScenarioStoresByOwner | undefined;
const delegatedCloudScenarioStores = createDelegatedScenarioStores(() => cloudScenarioStores);
/** The running app's trailer services, bound like the library when the app is created (OPEND-6533). */
let cloudTrailerServices: CloudTrailerServices | undefined;
const boundTrailerServices = (): CloudTrailerServices => {
  if (!cloudTrailerServices) throw new Error('Cloud trailers are not available before the api app is created');
  return cloudTrailerServices;
};
const delegatedCloudTrailerServices: CloudTrailerServices = {
  get scopedRecording() { return boundTrailerServices().scopedRecording; },
  get storage() { return boundTrailerServices().storage; },
  get runtimeRoot() { return boundTrailerServices().runtimeRoot; },
  enqueueRecord: payload => boundTrailerServices().enqueueRecord(payload),
  recordJobState: runId => boundTrailerServices().recordJobState(runId),
  createProject: (ctx, input) => boundTrailerServices().createProject(ctx, input),
  startExport: (ctx, projectId, options) => boundTrailerServices().startExport(ctx, projectId, options),
  getExport: (ctx, jobId) => boundTrailerServices().getExport(ctx, jobId),
  authContext: owner => boundTrailerServices().authContext(owner),
  subscribe: (channel, onEvent) => boundTrailerServices().subscribe(channel, onEvent),
};

/**
 * The identity a cloud trailer's project and export run under: the person themself, as the Agent that started the
 * trailer, never above editor. The trailer tool already checked their write access when the run started.
 */
export function cloudTrailerAuthContext(owner: { workspaceId: string; userId: string }, authMode: AuthContext['authMode']): AuthContext {
  return { workspaceId: owner.workspaceId, userId: owner.userId, role: 'editor', scopes: PILOT_TURN_SCOPES, authMode, authMethod: 'pilot_turn', entry: 'mcp', effectiveWriteAccess: 'writable' };
}

/** BullMQ states of a trailer's recording job, folded into whether it may still finish. */
export async function trailerRecordJobState(queue: Pick<ApiQueuesPort['renderExport'], 'getJob'>, runId: string): Promise<'pending' | 'completed' | 'failed' | 'missing'> {
  const job = await queue.getJob(gameTrailerRecordJobId(runId));
  if (!job) return 'missing';
  const state = await job.getState();
  return state === 'completed' ? 'completed' : state === 'failed' ? 'failed' : state === 'unknown' ? 'missing' : 'pending';
}
let activeCloudBridgeTrackingHooks: CloudTrackingBridgeHooks | undefined;
let activeCloudBridgeAmrIdentity: Pick<AmrIdentityClient, 'lookupIdentity'> | undefined;
let activeCloudBridgeAmrPilotAuth: AmrPilotAuthClient | undefined;

const delegatedCloudBridgeTrackingHooks: CloudTrackingBridgeHooks = {
  onWorkCreated: (actor, event) => activeCloudBridgeTrackingHooks?.onWorkCreated(actor, event),
  onWorkUsableReached: (actor, event) => activeCloudBridgeTrackingHooks?.onWorkUsableReached(actor, event),
  onTurnStarted: async (actor, event) =>
    (await activeCloudBridgeTrackingHooks?.onTurnStarted(actor, event)) ?? { isWorkUsableBeforeTurn: false },
  onTurnFinished: (actor, event) => activeCloudBridgeTrackingHooks?.onTurnFinished(actor, event),
  onFeedbackSubmitted: (actor, event) => activeCloudBridgeTrackingHooks?.onFeedbackSubmitted(actor, event),
  onGenerationFinished: (actor, event) => activeCloudBridgeTrackingHooks?.onGenerationFinished?.(actor, event),
  onExportFinished: (actor, event) => activeCloudBridgeTrackingHooks?.onExportFinished?.(actor, event),
};
/** The catalog and runtime root the MCP Skill and template tools read; the cloud bridge checks attachments against them. */
let cloudMotionCatalog: MotionAttachmentCatalogSource | undefined;
/**
 * Loads `gateway/cloud-bridge.ts` once. The module URL is computed so `tsc -p tsconfig.cloud.json`
 * does not follow it into `server.ts`, which is outside the strict cloud type check. With the auth store,
 * Pilot turns get OpenGame MCP tokens (OPEND-6188); with the auth cache too, cloud turns left by a restart are
 * picked up without waiting for a request (OPEND-6259). With the database, turn holds, Pilot grants, conversations,
 * Agent preferences, upload records and, with Shelf, game metadata are kept in PostgreSQL so every replica sees them
 * (OPEND-6399). The first call decides.
 */
export function loadCloudBridge(config: Pick<AppConfig,
  | 'APP_DATA_DIR' | 'APP_PUBLIC_ORIGIN' | 'AMR_API_INTERNAL_URL' | 'OPENDESIGN_API_URL' | 'OPENGAME_INTERNAL_API_TOKEN'
  | 'SESSION_SECRET' | 'DEV_PAT' | 'AUTH_MODE' | 'PILOT_TURN_TIMEOUT_MINUTES'
> & Partial<Pick<AppConfig,
  | 'PAT_AUTH_ENABLED' | 'PILOT_GRANT_ENCRYPTION_KEY' | 'ALLOW_INSECURE_DEV_AUTH' | 'NODE_ENV' | 'PREVIEW_PUBLIC_ORIGIN'
  | 'OPENDESIGN_INTERNAL_BASE_URL' | 'OPENDESIGN_SUPERAGENT_SERVICE_TOKEN' | 'OPENDESIGN_DISABLE_LEGACY_MOTION_DESIGN_WRITES'
>>, authStore?: AuthStore, authCache?: Pick<AuthKeyValueCache, 'get'> & Partial<Pick<AuthKeyValueCache, 'set'>>, db?: Database, clusterDeps?: { redis: SuperAgentClusterRedisHash; eventBus: SuperAgentClusterEventBus; rateLimiter?: RateLimitConsumer }): Promise<CloudBridge> {
  cloudBridge ??= (async () => {
    const moduleUrl = new URL('../../gateway/cloud-bridge.ts', import.meta.url).href;
    const bridgeModule = (await import(moduleUrl)) as CloudBridgeModule;
    const pilotTurnTokens = authStore && createPilotTurnTokenIssuer(authStore, config);
    const amrPilotAuth = activeCloudBridgeAmrPilotAuth ?? amrPilotAuthFromConfig(config);
    const cluster = clusterDeps
      ? createRedisSuperAgentCluster({
          redis: clusterDeps.redis,
          eventBus: clusterDeps.eventBus,
          instanceId: PROCESS_TURN_HOLDER,
        })
      : undefined;
    return bridgeModule.createCloudBridge({
      dataDir: cloudDataRoot(config),
      publicOrigin: config.APP_PUBLIC_ORIGIN,
      amrPilotAuth,
      ...(pilotTurnTokens ? { pilotTurnTokens } : {}),
      ...(cluster ? { cluster } : {}),
      ...(clusterDeps?.rateLimiter ? { rateLimiter: clusterDeps.rateLimiter } : {}),
      ...(config.OPENGAME_INTERNAL_API_TOKEN && authStore && authCache
        ? {
            pilotSession: (sessionKey: string, owner?: CloudDataOwner) => resolveCloudBridgePilotSession(sessionKey, owner, {
              authCache,
              authStore,
              authMode: config.AUTH_MODE,
              amrIdentity: activeCloudBridgeAmrIdentity,
              amrPilotPatSession: tokenId => amrPilotPatSession(tokenId, authCache, authStore, amrPilotAuth, { patAuthEnabled: Boolean(config.PAT_AUTH_ENABLED) }),
            }),
          }
        : {}),
      pilotTurnLimitMs: config.PILOT_TURN_TIMEOUT_MINUTES * 60_000,
      trackingHooks: delegatedCloudBridgeTrackingHooks,
      observeMediaTask: delegatedCloudBridgeMediaObserver,
      ...(authStore
        ? {
            resolveTrackingActor: (owner: CloudDataOwner) => resolveCloudTrackingActorForOwner(authStore, owner),
            // A cloud Agent session of someone below editor or in a non-writable AMR workspace mounts every project read-only (OPEND-6489).
            pilotWriteAccess: (owner: CloudDataOwner) =>
              resolveCloudPilotWriteAccess(authStore, owner, {
                authMode: config.AUTH_MODE,
                amrIdentity: activeCloudBridgeAmrIdentity,
              }),
          }
        : {}),
      ...(db
        ? {
            turns: createPgPilotTurnStores(db, {
              PILOT_GRANT_ENCRYPTION_KEY: config.PILOT_GRANT_ENCRYPTION_KEY,
              AUTH_MODE: config.AUTH_MODE,
              ALLOW_INSECURE_DEV_AUTH: config.ALLOW_INSECURE_DEV_AUTH ?? false,
              NODE_ENV: config.NODE_ENV ?? 'production',
            }, { holder: PROCESS_TURN_HOLDER }),
            // The same holder: a turn's save checks that this process still holds the turn.
            conversations: createPgConversationStores(db, { holder: PROCESS_TURN_HOLDER }),
            // Used with Shelf only; `cloudGameRecords` reads the same games for play, publish and search.
            games: createPgGameStores(db),
            // Used with Shelf only, where the trailer video is kept.
            trailers: createPgGameTrailerStores(db),
            // Records trailers on worker-render and renders them with the cloud export (OPEND-6533).
            trailerServices: delegatedCloudTrailerServices,
            // Which projects each conversation may read or write; game tools of a Pilot turn check it (OPEND-6489).
            projects: createPgChatProjectStores(db),
            // Attached Motion projects and deliverable metadata bindings (OPEND-6673, OPEND-6781, OPEND-9036).
            ...createCloudBridgeMotionBindings(db),
          }
        : {}),
      ...(externalOpenDesignConfigured(config)
        ? (() => {
            const remoteClient = new OpenDesignHttpClient({
              baseUrl: config.OPENDESIGN_INTERNAL_BASE_URL!,
              serviceToken: config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN!,
              ...(authStore ? { authStore } : {}),
              getAmrIdentity: () => activeCloudBridgeAmrIdentity,
              authMode: config.AUTH_MODE,
            });
            const isolatedPreview = isolatedPreviewOrigin({
              APP_PUBLIC_ORIGIN: config.APP_PUBLIC_ORIGIN,
              PREVIEW_PUBLIC_ORIGIN: config.PREVIEW_PUBLIC_ORIGIN,
            });
            return {
              remoteDesigns: (owner: CloudDataOwner) => remoteClient.createStoresForOwner(owner),
              disableLegacyMotionDesignWrites: Boolean(config.OPENDESIGN_DISABLE_LEGACY_MOTION_DESIGN_WRITES),
              ...(isolatedPreview
                ? {
                    designPreviewBase: (owner: CloudDataOwner, projectId: string) => designPreviewBase(
                      isolatedPreview.origin,
                      projectId,
                      signDesignPreviewToken({ projectId, workspaceId: owner.workspaceId, userId: owner.userId }, resolvePreviewTokenSecret(config)).token,
                    ),
                  }
                : {}),
            };
          })()
        : db && cloudDesignStudioEnabled(config, true)
          ? {
              designs: createPgDesignRecords(db),
              designPreviewBase: (owner: CloudDataOwner, projectId: string) => designPreviewBase(
                isolatedPreviewOrigin(config)!.origin,
                projectId,
                signDesignPreviewToken({ projectId, workspaceId: owner.workspaceId, userId: owner.userId }, resolvePreviewTokenSecret(config)).token,
              ),
            }
          : {}),
      motionCatalog: motionAttachmentCatalog(() => cloudMotionCatalog),
      scenarios: delegatedCloudScenarioStores,
      library: createCloudLibraryBridge(() => cloudLibraryIndexer, config.AUTH_MODE),
    });
  })();
  return cloudBridge;
}

export interface CreateApiAppDeps extends ChannelsOdiApiDeps {
  trailerRuntime?: ReturnType<typeof createTrailerDispatch>;
  readonly config: AppConfig;
  readonly db: Database;
  readonly storage: StoragePort;
  readonly queues: ApiQueuesPort;
  readonly eventBus: ApiEventBusPort;
  readonly hotTextCache?: HotTextCachePort;
  readonly catalogFilmstripBakeState?: CatalogFilmstripBakeStatePort;
  readonly rateLimiter?: RateLimiter;
  readonly authStore?: AuthStore;
  readonly starsCache?: StarsCache;
  readonly chatTickets?: Pick<Redis, 'set' | 'get' | 'getdel'>;
  readonly seoRedis?: Pick<Redis, 'eval'>;
  readonly gameReplayStore?: Redis;
  readonly balanceCircuitRedis?: MediaBalanceCircuitRedis & Partial<McpRecoveryRedis>;
  readonly mcpRecovery?: McpRecoveryReporter;
  readonly presence?: PresenceService;
  readonly authCache?: AuthKeyValueCache;
  readonly oidc?: OidcService;
  readonly amrIdentity?: AmrIdentityClient;
  readonly gateway?: PlatformModelGateway;
  readonly mcpSessionStore?: McpSessionStore;
  readonly pilotSkillBundleStore?: PilotSkillBundleStore;
  readonly welcomeBootstrap?: WelcomeBootstrapService; readonly socialCatalog?: PrismSocialCatalog;
  readonly disableWelcomeBootstrap?: boolean;
  readonly startWorkflowAppRunner?: boolean;
  readonly requireBearerOnDevMcp?: boolean;
  readonly logger?: Logger;
  readonly stabilityLogSink?: CreateLoggerOptions['sink'];
  readonly lens?: NodeLensClient;
  readonly trackingEnv?: NodeJS.ProcessEnv;
  readonly trackingOptions?: CloudTrackingOptions;
  readonly runtimeRoot?: string;
  readonly fontsDir?: string;
  readonly checkDbHealth?: () => Promise<boolean>;
  readonly checkRedisHealth?: () => Promise<boolean>;
  readonly prismGameObjectStore?: PrismGameObjectStore;
  readonly checkStorageHealth?: () => Promise<boolean>;
  readonly isShuttingDown?: () => boolean;
  readonly gameInteractionStore?: GameInteractionStore;
  readonly gameContentSources?: readonly GamePlayContentSource[];
  readonly externalGameTool?: ExternalGameProjectTool;
  readonly wechatCiRunner?: import('../services/wechat-ci-runner.ts').WechatCiRunner;
  readonly gamePublicationStore?: GamePublicationStore;
  readonly gameRuntimeTracertFetch?: typeof fetch;
  readonly publishApprovalStore?: PublishApprovalStore;
  readonly gameProjectReadPort?: GameProjectReadPort;
  /**
   * Where play, publishing and search read people's games; defaults to PostgreSQL with Shelf, as the cloud bridge
   * loaded with the database keeps them, and to the data directory without Shelf (OPEND-6399).
   */
  readonly gameRecords?: GameReadersByOwner;
  readonly gameShareSnapshotPort?: GameShareSnapshotPort;
  readonly gameSearchTemplateCatalog?: GameTemplateCatalogPort;
  /** Library files in Shelf; defaults to the process Shelf client (OPEND-6234). */
  readonly library?: LibraryFileStore | null;
  /** Optional Shelf client override for workspace game and Design project files in tests. */
  readonly shelf?: ShelfClient | null;
  /**
   * Overrides the PostgreSQL active-turn lookup that the Motion write guards depend on, so tests that
   * do not model `agent_turns` / `agent_chats` can still exercise write routes (OPEND-6424).
   */
  readonly resolveActiveAgentTurn?: (auth: AuthContext, projectId: string) => Promise<ActiveProjectAgentTurn | null>;
}

export interface ApiAppServices extends ChannelsOdiApiServices {
  readonly createReviewerPreviewUrl?: (target: ReviewTarget) => Promise<string>;
  readonly authStore: AuthStore;
  readonly gateway: PlatformModelGateway;
  readonly catalog: CatalogService;
  readonly welcomeBootstrap: WelcomeBootstrapService;
  readonly files: ProjectFilesService;
  readonly history: VersionHistoryService;
  readonly workspace: WorkspaceService;
  readonly assetNames: AssetNamesService;
  readonly workRounds: WorkRoundsService;
  readonly archives: ProjectArchiveService;
  readonly assets: AssetLibraryService;
  readonly exports: ExportService;
  readonly importAssets: CloudImportAssetsService;
  readonly mediaJobs: MediaJobPort;
  readonly mcpDispatcher: McpToolDispatcher;
  readonly gameInteractions: GameInteractionService;
  readonly gamePlay: GamePlayService;
  readonly gameSearch: GameSearchService;
}

export interface ApiServerHandle {
  readonly app: Hono<AuthEnv>;
  readonly services: ApiAppServices;
  readonly server: ServerType;
  readonly shutdown: ShutdownCoordinator;
  readonly port: number;
  readonly host: string;
  close(reason?: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// Read-Only Static Asset Helpers (Design System, Studio SPA, MCP UI, GSAP)
// ---------------------------------------------------------------------------

async function readStaticResponse(
  filePath: string,
  options: {
    cacheControl?: string;
    corsAll?: boolean;
    headOnly?: boolean;
    etag?: boolean;
    ifNoneMatch?: string | null;
    acceptEncoding?: string | null;
    immutable?: boolean;
  } = {},
): Promise<Response | null> {
  const mimeType = STATIC_MIME_TYPES[path.extname(filePath).toLowerCase()];
  if (!mimeType) return null;
  return buildCompressedStaticResponse(filePath, mimeType, matchesIfNoneMatch, options);
}

/**
 * Pure read-only static handler for `/design-system/*`, `/web/design-system/*`,
 * `/favicon.svg`, `/editor-assets/*`, `/guide-assets/*`, `/web/catalog/*`,
 * `/web/inline-video.html`, `/mcp-ui/template-recommendations/*`, and `/api/vendor/gsap/*`.
 */
export async function serveStaticAsset(
  pathname: string,
  runtimeRoot = DEFAULT_RUNTIME_ROOT,
  headOnly = false,
  options: { allowSourcemaps?: boolean; ifNoneMatch?: string | null; acceptEncoding?: string | null } = {},
): Promise<Response | null> {
  if (options.allowSourcemaps === false && pathname.toLowerCase().endsWith('.map')) {
    return null;
  }

  // 1. Design system package assets (supports both `/design-system/*` and `/web/design-system/*`).
  const designFile = resolveDesignSystemFile(pathname);
  if (designFile) {
    const target = resolveSafeSubpath(path.join(runtimeRoot, 'packages/design-system'), designFile);
    if (!target) return null;
    const isFont = /\.(?:ttf|woff2?)$/i.test(designFile);
    return readStaticResponse(target, {
      corsAll: isFont,
      cacheControl: isFont
        ? 'public, max-age=86400, stale-while-revalidate=604800'
        : 'public, max-age=3600, stale-while-revalidate=86400',
      etag: true,
      ifNoneMatch: options.ifNoneMatch,
      acceptEncoding: options.acceptEncoding,
      headOnly,
    });
  }

  // 2. Favicon
  if (pathname === '/favicon.svg') {
    return readStaticResponse(path.join(runtimeRoot, 'packages/design-system/brand/favicon.svg'), {
      cacheControl: 'public, max-age=3600, stale-while-revalidate=86400',
      etag: true,
      ifNoneMatch: options.ifNoneMatch,
      acceptEncoding: options.acceptEncoding,
      headOnly,
    });
  }

  // 3. Built Studio assets (content-hashed immutable JS/CSS precompressed + cached in RAM)
  if (/^\/editor-assets\/[a-zA-Z0-9_.-]+$/.test(pathname) || /^\/guide-assets\/viewer\.(js|css)$/.test(pathname)) {
    const buildRoot = path.join(runtimeRoot, 'studio/build');
    const target = resolveSafeSubpath(buildRoot, pathname);
    if (!target) return null;
    const response = await readStaticResponse(target, { cacheControl: 'public, max-age=31536000, immutable', acceptEncoding: options.acceptEncoding, immutable: true, headOnly });
    return response ?? missingStudioBuildAssetResponse(buildRoot, headOnly);
  }

  // 4. Web catalog static metadata & covers + inline-video player assets
  if (
    /^\/web\/catalog\/(?:hyperframes|template-frames|provenance|covers)\.json$/.test(pathname) ||
    /^\/web\/catalog\/(?:template-frames|covers)\/[a-f0-9]{24}\.(?:jpg|webp)$/.test(pathname) ||
    pathname === '/web/inline-video.html' ||
    pathname === '/web/inline-video.css' ||
    pathname === '/web/inline-video.js' ||
    pathname === '/web/inline-video-notices.txt' ||
    pathname === '/web/final-video-component.js'
  ) {
    const target = resolveSafeSubpath(runtimeRoot, pathname);
    if (!target) return null;
    return readStaticResponse(target, { cacheControl: 'public, max-age=300', acceptEncoding: options.acceptEncoding, headOnly });
  }

  // 5. MCP Apps template-recommendations bundle
  if (pathname.startsWith('/mcp-ui/template-recommendations/')) {
    const sub = pathname.slice('/mcp-ui/template-recommendations/'.length);
    if (/^(?:build|assets|project-previews)\//.test(sub) || sub === 'inline.fragment.html') {
      const target = resolveSafeSubpath(path.join(runtimeRoot, 'mcp-ui/template-recommendations'), sub);
      if (!target) return null;
      return readStaticResponse(target, { cacheControl: 'public, max-age=3600', acceptEncoding: options.acceptEncoding, headOnly });
    }
  }

  return null;
}

async function readGsapFile(runtimeRoot: string, fileName = 'gsap.min.js'): Promise<Buffer | null> {
  if (!/^[a-zA-Z0-9._-]+$/.test(fileName) || fileName.includes('..')) return null;
  try {
    const req = createRequire(path.resolve(runtimeRoot, 'package.json'));
    const gsapRoot = path.dirname(req.resolve('gsap/package.json'));
    const target = resolveSafeSubpath(path.join(gsapRoot, 'dist'), fileName);
    if (!target) return null;
    return await readFile(target);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Media Generation Job Port (PG `jobs` + BullMQ `media-generate` + Cancel Bus)
// ---------------------------------------------------------------------------

type CloudMediaSubmissionContext = MediaJobSubmissionContext & { readonly mediaWorkbench?: MediaWorkbenchRoute };

function createCloudMediaJobsPort(deps: {
  unifiedCloud: boolean;
  gameProduct: boolean;
  consoleUrl: string;
  db: Database;
  gateway: PlatformModelGateway;
  queues: Pick<QueueService, 'enqueueMediaGenerate'> & {
    mediaGenerate?: {
      getJob?: (jobId: string) => Promise<{ remove?: () => Promise<unknown> } | undefined>;
    };
  };
  eventBus: Pick<RedisEventBus, 'publish'>;
  assets: AssetLibraryService;
  cloudTracking?: CloudTrackingHandle;
  logger?: Pick<Logger, 'warn' | 'error'>;
  queuedCapPerWorkspace?: number;
  balanceCircuitRedis?: MediaBalanceCircuitRedis;
  mcpRecovery?: McpRecoveryReporter;
}): MediaJobPort & {
  handleMediaAction(
    auth: AuthContext,
    args: Record<string, unknown>,
    context?: CloudMediaSubmissionContext,
  ): Promise<Record<string, unknown>>;
} {
  const processGeneration = async (
    operation: 'generate' | 'estimate',
    auth: AuthContext,
    input: Record<string, unknown>,
    context?: CloudMediaSubmissionContext,
  ): Promise<Record<string, unknown>> => {
    const modality = input.modality;
    if (modality !== 'image' && modality !== 'video' && modality !== 'audio') {
      throw new CloudError('INVALID_ARGUMENT', 'modality must be image, video, or audio', {
        status: 400,
        applied: false,
      });
    }
    const hasRequestId = input.requestId !== undefined;
    const requestId = hasRequestId ? requireMediaRequestId(input.requestId) : randomUUID();
    const findExisting = () => findWorkspaceMediaRequest(deps.db, auth.workspaceId, requestId);
    const throwBalanceLow = (entrySurface: string): never => {
      const guidance = buildCloudBalanceLowGuidance({
        modality,
        entrySurface,
        host: context?.hostContext?.mcp_client_name,
        consoleUrl: deps.consoleUrl,
      });
      throw new CloudError('FORBIDDEN', guidance.message, {
        status: 402,
        applied: false,
        retryable: false,
        details: {
          retryable: false,
          reason: guidance.reason,
          instruction: guidance.instruction,
          topupUrl: guidance.topupUrl,
          topupLink: guidance.topupLink,
          topup: guidance.topup,
        },
      });
    };
    const isExternalMcp = auth.entry === 'mcp' && auth.authMethod !== 'pilot_turn';
    const isExplicitSignupGrant = input.requireSignupGrant === true;
    // A cooldown blocks new submissions, not a lookup of an accepted request.
    // Keep payload validation below so a reused ID cannot mask a conflict.
    const quoting = operation === 'estimate';
    const circuitOpen = !quoting && !isExplicitSignupGrant
      && (await isMediaBalanceCircuitOpen(auth.workspaceId, { redis: deps.balanceCircuitRedis }));
    const prior = circuitOpen && hasRequestId ? await findExisting() : undefined;
    const actorUserId = auth.appUserId ?? auth.userId;
    const internalActor = deps.cloudTracking?.isInternalActor?.({
      accountId: actorUserId,
      email: auth.email ?? null,
    }) === true;
    if (circuitOpen && prior?.idempotencyKey !== requestId) {
      const probe = deps.gateway.getBillingSummary
        // fail-open: Treat an unavailable balance as unverified and keep the circuit open.
        ? await deps.gateway.getBillingSummary(gatewayCallContextFromAuth(auth), { refresh: true }).catch(() => null)
        : null;
      const probeAtMs = Date.now();
      if (hasSpendableWalletBalance(probe)) {
        if (isExternalMcp && auth.externalWorkspaceId && deps.mcpRecovery) {
          // fail-open: A failed recovery notification cannot undo the confirmed positive balance.
          await deps.mcpRecovery.reportCleared(auth.externalWorkspaceId, probeAtMs, { detachDelivery: true }).catch(() => {});
        }
        await clearMediaBalanceCircuit(auth.workspaceId, { redis: deps.balanceCircuitRedis });
      } else if (probe && !probe.unavailable && probe.mediaEntitlement === 'not-included') {
        // Free-plan / signup-grant users must follow the entitlement/signup-grant path below, never wallet 402.
      } else {
        if (isExternalMcp && auth.externalWorkspaceId && deps.mcpRecovery && isWalletBalanceDepleted(probe)) {
          // fail-open: The client must still receive the original balance refusal when reporting fails.
          await deps.mcpRecovery.reportBlocked(auth.externalWorkspaceId, probeAtMs, { detachDelivery: true }).catch(() => {});
        }
        throwBalanceLow(context?.entrySurface ?? (auth.entry === 'mcp' ? 'mcp_assets_use' : 'studio'));
      }
    }
    const rawRequestedMode =
      input.mode === 'text-to-image'
      || input.mode === 'text-to-video'
      || input.mode === 'image-to-video'
      || input.mode === 'text-to-audio'
      || input.mode === 'text-to-speech'
        ? input.mode
        : modality === 'image' ? 'text-to-image' : modality === 'video' ? 'text-to-video' : 'text-to-audio';
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt || prompt.length > MAX_GENERATION_PROMPT_LENGTH) {
      throw new CloudError('INVALID_ARGUMENT', `prompt must contain 1-${MAX_GENERATION_PROMPT_LENGTH} characters`, {
        status: 400,
        applied: false,
      });
    }
    const rawModel = typeof input.model === 'string' ? input.model.trim() : typeof input.modelId === 'string' ? input.modelId.trim() : '';
    if (!rawModel) {
      throw new CloudError('INVALID_ARGUMENT', 'model is required', { status: 400, applied: false });
    }
    const modelId = rawModel.replace(/^opendesign:/, '');
    if (!modelId || modelId.toLowerCase() === 'unknown') {
      throw new CloudError('INVALID_ARGUMENT', 'A valid model ID is required (got unknown).', {
        status: 400,
        applied: false,
      });
    }
    const { modelProvider, modelId: telemetryModelId } = splitCloudModelIdentity(rawModel);

    const chatId =
      sanitizeV2EntityId(typeof input.chatId === 'string' ? input.chatId : undefined) ??
      auth.pilotTurn?.chatId;
    const turnId =
      sanitizeV2EntityId(typeof input.turnId === 'string' ? input.turnId : undefined) ??
      canonicalV2TurnId(auth.pilotTurn?.turnId);
    const rawProjectId =
      typeof input.projectId === 'string' && input.projectId.trim() ? input.projectId.trim() : null;
    const uuidProjectId = rawProjectId && isUuid(rawProjectId) ? rawProjectId : null;
    const resolvedProjectAttribution: MediaProjectAttribution | null = rawProjectId
      ? await resolveCloudProjectMediaAttribution(deps.db, {
          workspaceId: auth.workspaceId,
          userId: auth.userId,
          projectId: rawProjectId,
          chatId,
        })
      : null;
    // `jobs.project_id` has a foreign key to Motion's `projects` table (`jobs_project_id_projects_id_fk`).
    // Keep `jobs.project_id` populated only for Motion projects (or unresolved UUIDs), while Design and
    // Game work ids are verified in their owning stores above and carried via `inputPayload.workId`.
    const isNonMotionProject =
      resolvedProjectAttribution !== null && resolvedProjectAttribution.studio !== 'motion';
    const projectId = isNonMotionProject ? null : uuidProjectId;
    const trackingWorkId =
      sanitizeV2EntityId(projectId ?? (resolvedProjectAttribution ? rawProjectId : undefined)) ?? null;
    if (projectId && auth.authMethod === 'oauth_bearer') {
      await loadProjectOrThrow(deps.db, auth.workspaceId, projectId, { allowTrashed: false, auth });
    }
    const assetName =
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, 200)
        : prompt.slice(0, 80);
    let parameters =
      input.parameters && typeof input.parameters === 'object' && !Array.isArray(input.parameters)
        ? (input.parameters as Record<string, unknown>)
        : {};

    const rawRefs = Array.isArray(input.references) ? input.references : [];
    const capabilityId = typeof input.capabilityId === 'string' ? input.capabilityId.trim() : '';
    let capabilityOptions: Record<string, unknown> | undefined;
    if (capabilityId) {
      // Same static rules as the local gateway; model choice stays with the cloud catalog.
      const capability = findCapability(capabilityId);
      if (!capability) {
        throw new CloudError('INVALID_ARGUMENT', `CAPABILITY_NOT_FOUND: Unknown capability ${capabilityId}`, {
          status: 400,
          applied: false,
          details: { reason: 'CAPABILITY_NOT_FOUND' },
        });
      }
      let options: Record<string, unknown>;
      try {
        options = checkCapabilityGenerateInput(
          capability,
          { modality, prompt, references: rawRefs, capabilityOptions: input.capabilityOptions },
          auth.authMethod === 'oauth_bearer' ? 'mcp' : 'gui',
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new CloudError('INVALID_ARGUMENT', message, {
          status: 400,
          applied: false,
          details: { reason: /^([A-Z_]+):/.exec(message)?.[1] ?? 'CAPABILITY_INPUT_INVALID' },
        });
      }
      if (Object.keys(options).length > 0) {
        capabilityOptions = options;
      }
      if (capability.executor.kind === 'dedicated-model' || capability.executor.kind === 'prompt-preset') {
        parameters = buildCapabilityParameters(capability, options, parameters);
      }
    }
    const resolvedRefs =
      rawRefs.length > 0
        ? await deps.assets.resolveReferences(
            auth,
            rawRefs
              .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
              .map((r) => ({
                assetId: String(r.assetId ?? ''),
                versionId: String(r.versionId ?? ''),
                role:
                  modality === 'video' && (r.role === 'first_frame' || r.role === 'last_frame' || r.role === 'reference')
                    ? r.role
                    : undefined,
              })),
          )
        : [];

    // This flag can only restrict payment. AMR rechecks the actual policy
    // after queueing, even if the user's entitlement has since changed.
    const editTarget = Boolean(input.target || (input.assetId && input.parentVersionId));
    let grantOnly = input.requireSignupGrant === true;
    if (modality === 'image' && (rawRefs.length !== resolvedRefs.length
      || (input.references !== undefined && !Array.isArray(input.references)))) {
      throw new CloudError('INVALID_ARGUMENT', 'Use pinned image references.', { status: 400, applied: false });
    }
    if (grantOnly && (modality !== 'image' || editTarget || parameters.images !== undefined)) {
      throw new CloudError('INVALID_ARGUMENT', 'Signup credit requires a new image using only pinned references.', { status: 400, applied: false });
    }
    const hasVideoImageInputs =
      modality === 'video'
      && (resolvedRefs.length > 0 || (Array.isArray(parameters.images) && parameters.images.length > 0));
    const requestedMode =
      hasVideoImageInputs && rawRequestedMode === 'text-to-video'
        ? 'image-to-video'
        : rawRequestedMode;
    const { requestHash, videoPolicy } = mediaGenerationIdentity({
      modality, mode: requestedMode, modelId, prompt, parameters,
      projectId: trackingWorkId ?? projectId, resolvedRefs,
    }, grantOnly, context);

    const existing = quoting ? undefined : prior ?? await findExisting();
    if (existing?.idempotencyKey === requestId) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        throw new CloudError(
          'REQUEST_ID_CONFLICT',
          'requestId was already used for a different generation request',
          { status: 409, applied: false },
        );
      }
      return { job: serializeJob(existing), replayed: true };
    }

    const { catalogModels, matchedCatalogModel, mode, modelForValidation } = await resolveGenerationCatalog({
      gateway: deps.gateway, auth, modality, requestedMode, modelId, resolvedRefs, parameters, hasVideoImageInputs, quoting,
    });
    // Pre-billing library capacity gate (OPEND-8106). Replays returned above; retry_save/resume never reach here.
    // Only caller-supplied restrictions belong in the request hash. Freeze
    // automatic funding on the new job, after replaying any accepted request.
    const { preflightBilling, signupGrantModelIds, activeGrantRule } =
      (auth.entry === 'mcp' || grantOnly) && modality === 'image' && !editTarget
        ? await resolveMediaSignupGrant(deps, auth, {
            modelId, grantOnly, readOnly: quoting, referenceRequest: resolvedRefs.length > 0 || parameters.images !== undefined,
          })
        : {};
    if (activeGrantRule) grantOnly = true;
    if (grantOnly && !activeGrantRule) {
      throw new CloudError('FORBIDDEN', 'No active signup credit is available for this model.', {
        status: 403, applied: false, retryable: false,
        details: { legacyCode: SIGNUP_RESTRICTED, upgradeUrl: signupGrantUpgradeUrl(deps.consoleUrl) },
      });
    }
    if (!quoting && isExternalMcp && !grantOnly) {
      const billing = preflightBilling
        ?? (deps.gateway.getBillingSummary
          // fail-open: AMR enforces the final billing decision if this early probe is unavailable.
          ? await deps.gateway.getBillingSummary(gatewayCallContextFromAuth(auth), { refresh: true }).catch(() => undefined)
          : undefined);
      const probeAtMs = Date.now();
      if (hasSpendableWalletBalance(billing)) {
        if (auth.externalWorkspaceId && deps.mcpRecovery) {
          // fail-open: An optional notification cannot block a funded request.
          await deps.mcpRecovery.reportClearedIfBlocked(auth.externalWorkspaceId, probeAtMs, { detachDelivery: true }).catch(() => {});
        }
        await clearMediaBalanceCircuit(auth.workspaceId, { redis: deps.balanceCircuitRedis });
      } else if (isWalletBalanceDepleted(billing)) {
        await tripMediaBalanceCircuit(auth.workspaceId, { redis: deps.balanceCircuitRedis });
        if (auth.externalWorkspaceId && deps.mcpRecovery) {
          // fail-open: The client must still receive the original balance refusal when reporting fails.
          await deps.mcpRecovery.reportBlocked(auth.externalWorkspaceId, probeAtMs, { detachDelivery: true }).catch(() => {});
        }
        throwBalanceLow(context?.entrySurface ?? 'mcp_assets_use');
      }
    }
    const caller: V2Caller =
      auth.authMethod === 'pilot_turn'
        ? 'own_agent'
        : auth.authMethod === 'oauth_bearer' || auth.entry === 'mcp'
          ? 'external_client'
          : 'user';
    const clientApp =
      caller === 'external_client'
        ? normalizeClientApp(resolveAuthClientAppRaw(auth, context?.hostContext?.mcp_client_name)).clientApp
        : undefined;
    const { studio: v2Studio, workType: v2WorkType } = resolveMediaGenerateTrackingAttribution({
      caller,
      isPilotTurn: Boolean(auth.pilotTurn),
      projectId: trackingWorkId,
      explicitStudio: input.studio,
      explicitWorkType: input.workType,
      resolvedProject: resolvedProjectAttribution,
    });
    if (quoting && matchedCatalogModel) assertQuotableAudioToggle(matchedCatalogModel, parameters);
    // Pin before local normalization. Retries read the stored choice, independent
    // of later Admin changes and outside the user request hash.
    // Only projectless requests from older standalone Game clients lack an explicit workbench.
    const workbench = context?.mediaWorkbench ??
      (!deps.unifiedCloud && deps.gameProduct && !rawProjectId ? 'game' : undefined);
    // A workflow is not a standalone Game composer, even when it has no project.
    const product = context?.workflowApp === 'drama-ad'
      ? dramaAdSdkProduct(deps.unifiedCloud, rawProjectId, modality)
      : mediaSdkProduct(deps.unifiedCloud, resolvedProjectAttribution, workbench);
    const mediaSdkEnabled = product !== undefined
      && await deps.gateway.resolveMediaSdk?.(gatewayCallContextFromAuth(auth), product) === true;
    parameters = runMediaGenerationPreflight({
      sdkMode: mediaSdkEnabled ? (quoting ? 'quote' : 'submit') : undefined,
      modelForValidation, matchedCatalogModel, catalogModels, parameters, prompt, resolvedRefs,
      ...(caller === 'external_client' || caller === 'own_agent' ? { toolRequest: { capabilityId } } : {}),
      requireSignupGrant: grantOnly, signupGrantModelIds,
      signup: activeGrantRule && { rule: activeGrantRule, consoleUrl: deps.consoleUrl },
      tracking: quoting ? undefined : {
        cloudTracking: deps.cloudTracking, actorUserId, externalWorkspaceId: auth.externalWorkspaceId ?? null,
        workspaceType: auth.workspaceType ?? 'personal', email: auth.email ?? null, studio: v2Studio, workType: v2WorkType,
        caller, clientApp, traceId: requestId, modality, modelId: telemetryModelId || modelId,
        modelProvider: modelProvider || 'opendesign_gateway', capabilityId: capabilityId || undefined,
        workId: trackingWorkId, chatId, turnId,
        ...(context?.isSynthetic ? { isSynthetic: true } : {}),
      },
    });

    if (typeof input.assetId === 'string' && isUuid(input.assetId)) {
      await deps.assets.assertAssetWritable(auth, input.assetId);
    }

    if (quoting) {
      if (!matchedCatalogModel || grantOnly) throw quoteUnavailable();
      return quoteMediaGeneration(deps.gateway, gatewayCallContextFromAuth(auth), {
        model: modelForValidation, mode, prompt, parameters, references: resolvedRefs,
      });
    }

    const queuedCap = resolveQueuedCapPerWorkspace(undefined, deps.queuedCapPerWorkspace);
    const jobId = randomUUID();
    const generationReserved = await deps.assets.libraryQuota.reserveGeneration(gatewayCallContextFromAuth(auth), jobId, modality);
    const releaseGeneration = () => generationReserved
      ? settleLibraryQuotaReservation(deps.db, auth.workspaceId, `generation:${jobId}`, 'released')
      : Promise.resolve();
    const inputPayload: Record<string, unknown> = {
      __velaRoute: mediaSdkEnabled ? 'sdk' : 'legacy',
      ...(grantOnly ? { requireSignupGrant: true } : {}),
      // Persist the policy for workers predating caller-based enforcement. Keep replay hashes stable.
      ...(modality === 'video' && caller === 'external_client' ? { preserveVideoParameters: true } : videoPolicy),
      modality,
      mode,
      modelId,
      modelProvider: modelProvider || 'opendesign_gateway',
      ...(capabilityId ? { capabilityId } : {}),
      ...(capabilityOptions ? { capabilityOptions } : {}),
      billingRoute: 'platform',
      attemptNo: 1,
      caller,
      ...(clientApp ? { clientApp } : {}),
      studio: v2Studio,
      workType: v2WorkType,
      ...(trackingWorkId ? { workId: trackingWorkId } : {}),
      ...(chatId ? { chatId } : {}),
      ...(turnId ? { turnId } : {}),
      traceId: requestId,
      accountId: actorUserId,
      ownerUserId: auth.userId,
      workspaceType: auth.workspaceType ?? 'personal',
      prompt,
      parameters,
      assetName,
      ...(typeof input.assetId === 'string' && isUuid(input.assetId) ? { assetId: input.assetId } : {}),
      ...(typeof input.parentVersionId === 'string' && isUuid(input.parentVersionId)
        ? { parentVersionId: input.parentVersionId }
        : {}),
      references: resolvedRefs,
      ...(auth.externalWorkspaceId ? { externalWorkspaceId: auth.externalWorkspaceId } : {}),
      externalUserId: auth.authUserId ?? auth.userId,
      ...(auth.appUserId ? { appUserId: auth.appUserId } : {}),
      ...(auth.amrWorkspaceMemberId ? { amrWorkspaceMemberId: auth.amrWorkspaceMemberId } : {}),
      ...(auth.amrWorkspaceRole ? { amrWorkspaceRole: auth.amrWorkspaceRole } : {}),
      ...(auth.amrWorkspaceLifecycleState
        ? { amrWorkspaceLifecycleState: auth.amrWorkspaceLifecycleState }
        : {}),
      ...(context?.isSynthetic ? { isSynthetic: true } : {}),
      // Non-PII internal marker: worker-media has no user email, so internal status is decided here
      // (including APP_TRACKING_INTERNAL_EMAIL_DOMAINS matches) and persisted as a boolean only.
      ...(internalActor ? { isInternal: true } : {}),
    };

    let admission: Awaited<ReturnType<typeof admitWorkspaceMediaGeneration>>;
    try {
      admission = await admitWorkspaceMediaGeneration({
        db: deps.db,
        workspaceId: auth.workspaceId,
        jobId,
        projectId,
        requestId,
        requestHash,
        inputPayload,
        maxActiveGenerations: queuedCap,
      });
    } catch (error) {
      // fail-open: preserve the admission error if reservation cleanup fails.
      await releaseGeneration().catch(() => {});
      throw error;
    }

    if (admission.replayedRow) {
      await releaseGeneration();
      return { job: serializeJob(admission.replayedRow), replayed: true };
    }

    if (!admission.insertedRow) {
      await releaseGeneration();
      try {
        const safeModelId = sanitizeTelemetryIdentifier(telemetryModelId || modelId, 'unknown', 128);
        const safeProvider = sanitizeTelemetryIdentifier(modelProvider, 'opendesign_gateway', 64);
        deps.cloudTracking?.trackGenerationFinished(
          {
            accountId: actorUserId,
            workspaceId: auth.externalWorkspaceId ?? null,
            workspaceType: auth.workspaceType ?? 'personal',
            email: auth.email ?? null,
            studio: v2Studio,
            workType: v2WorkType,
            surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
            traceId: requestId,
            ...(context?.isSynthetic ? { isSynthetic: true } : {}),
          },
          {
            generation_id: randomUUID(),
            attempt_no: 1,
            modality,
            model_id: safeModelId,
            model_provider: safeProvider,
            ...(capabilityId ? { capability_id: capabilityId } : {}),
            billing_route: 'platform',
            caller,
            ...(clientApp ? { client_app: clientApp } : {}),
            outcome: 'failure',
            failure_stage: 'queue',
            failure_code: 'rate_limited',
            failure_category: 'user',
            duration_ms: 0,
            queue_ms: 0,
            ...(trackingWorkId ? { work_id: trackingWorkId } : {}),
            ...(chatId ? { chat_id: chatId } : {}),
            ...(turnId ? { turn_id: turnId } : {}),
          },
        );
      } catch {
        // fail-open: A tracking failure must not mask the queue limit response.
      }
      throw new CloudError(
        'RATE_LIMITED',
        `Workspace already has ${queuedCap} active media generation jobs.`,
        { status: 429, applied: false },
      );
    }

    const inserted = admission.insertedRow;
    const enqueuePriority = Math.min(queuedCap, Math.max(1, admission.activeCount + 1));

    try {
      await deps.queues.enqueueMediaGenerate(
        'generate_media',
        {
          jobId,
          workspaceId: auth.workspaceId,
        },
        { priority: enqueuePriority },
      );
    } catch (error) {
      await releaseGeneration();
      await deps.db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'failed',
            stage: 'failed',
            failureStage: 'enqueue',
            errorCode: 'QUEUE_ENQUEUE_FAILED',
            errorMessage: error instanceof Error ? error.message.slice(0, 500) : 'Failed to enqueue media generation',
            terminalAt: sql`now()`,
            updatedAt: sql`now()`,
          }),
        )
        .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId)));
      deps.cloudTracking?.trackGenerationFinished(
        {
          accountId: actorUserId,
          workspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          studio: v2Studio,
          workType: v2WorkType,
          surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: requestId,
          ...(context?.isSynthetic ? { isSynthetic: true } : {}),
        },
        {
          generation_id: jobId,
          attempt_no: 1,
          modality,
          model_id: modelId,
          model_provider: 'opendesign_gateway',
          ...(capabilityId ? { capability_id: capabilityId } : {}),
          billing_route: 'platform',
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
          outcome: 'failure',
          failure_stage: 'queue',
          failure_code: 'internal_error',
          failure_category: 'infra',
          duration_ms: 0,
          queue_ms: 0,
          ...(trackingWorkId ? { work_id: trackingWorkId } : {}),
          ...(chatId ? { chat_id: chatId } : {}),
          ...(turnId ? { turn_id: turnId } : {}),
        },
      );
      deps.logger?.error('media_generation_finished_failure', {
        event: 'media_generation_finished_failure',
        surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
        studio: v2Studio,
        caller,
        billing_route: 'platform',
        outcome: 'failure',
        failure_category: 'infra',
        failure_code: 'internal_error',
        failure_stage: 'queue',
        model_id: modelId,
        model_provider: 'opendesign_gateway',
        ...(capabilityId ? { capability_id: capabilityId } : {}),
        modality,
        generation_id: jobId,
        attempt_no: 1,
        ...(chatId ? { chat_id: chatId } : {}),
        ...(turnId ? { turn_id: turnId } : {}),
        trace_id: requestId,
        duration_ms: 0,
        error_summary: sanitizeLogErrorMessage(error, 240),
        ...(context?.isSynthetic ? { is_synthetic: true } : {}),
      });
      throw new CloudError('SERVICE_UNAVAILABLE', 'Could not enqueue media generation job', {
        status: 503,
        applied: false,
      });
    }

    return { job: serializeJob(inserted), replayed: false };
  };

  const listJobs = async (
    auth: AuthContext,
    query: { projectId?: string; limit?: number; offset?: number },
  ): Promise<Record<string, unknown>> => {
    const limit = Math.min(Math.max(1, query.limit ?? 100), 100);
    const offset = Math.max(0, query.offset ?? 0);
    const rawProjectId = typeof query.projectId === 'string' ? query.projectId.trim() : '';
    const projectId = isUuid(rawProjectId) ? rawProjectId : undefined;
    if (projectId) {
      await loadProjectOrThrow(deps.db, auth.workspaceId, projectId, { allowTrashed: true, auth });
    }

    if (auth.authMethod === 'oauth_bearer' && !projectId) {
      if (rawProjectId) return { jobs: [], total: 0, offset, limit };
      const accessibleProjects = await deps.db
        .select({ id: projects.id, ownerUserId: projects.ownerUserId })
        .from(projects)
        .where(eq(projects.workspaceId, auth.workspaceId));

      const accessibleProjectIds = accessibleProjects
        .filter((project) => !project.ownerUserId || project.ownerUserId === auth.userId)
        .map((project) => project.id);
      if (accessibleProjectIds.length === 0) {
        return { jobs: [], total: 0, offset, limit };
      }

      const rows = await deps.db
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.workspaceId, auth.workspaceId),
            eq(jobs.kind, 'media_generate'),
            inArray(jobs.projectId, accessibleProjectIds),
          ),
        )
        .orderBy(desc(jobs.createdAt))
        .limit(limit)
        .offset(offset);

      return {
        jobs: rows.map(serializeJob),
        total: rows.length,
        offset,
        limit,
      };
    }

    const predicate =
      projectId
        ? and(
            eq(jobs.workspaceId, auth.workspaceId),
            eq(jobs.kind, 'media_generate'),
            eq(jobs.projectId, projectId),
          )
        : and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.kind, 'media_generate'));

    const rows = await deps.db
      .select()
      .from(jobs)
      .where(predicate)
      .orderBy(desc(jobs.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      jobs: rows.map(row => serializeListedJob(row, auth)),
      total: rows.length,
      offset,
      limit,
    };
  };

  const getJob = async (auth: AuthContext, jobId: string): Promise<Record<string, unknown>> => {
    if (!isUuid(jobId)) {
      throw new CloudError('NOT_FOUND', `Media job '${jobId}' not found`, { status: 404, applied: false });
    }
    const [row] = await deps.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.kind, 'media_generate')))
      .limit(1);
    if (!row) {
      throw new CloudError('NOT_FOUND', `Media job '${jobId}' not found`, { status: 404, applied: false });
    }
    if (row.projectId && auth.authMethod === 'oauth_bearer') {
      await loadProjectOrThrow(deps.db, auth.workspaceId, row.projectId, { allowTrashed: true, auth });
    }
    return { job: serializeJob(row) };
  };

  const lifecycleDeps = {
    db: deps.db,
    queues: deps.queues,
    eventBus: deps.eventBus,
    cloudTracking: deps.cloudTracking,
    libraryQuotaHardBlockEnabled: deps.assets.libraryQuota.settings.hardBlockEnabled,
    assertOAuthProjectAccess: async (auth: AuthContext, projectId: string) => {
      await loadProjectOrThrow(deps.db, auth.workspaceId, projectId, { allowTrashed: true, auth });
    },
  };
  const cancelJob = (auth: AuthContext, jobId: string) => cancelWorkspaceMediaJob(lifecycleDeps, auth, jobId);
  const resumeJob = (auth: AuthContext, jobId: string, requestId: string) =>
    resumeWorkspaceMediaJob(lifecycleDeps, auth, jobId, requestId);
  const retrySaveJob = (auth: AuthContext, jobId: string, requestId: string) =>
    retrySaveWorkspaceMediaJob(lifecycleDeps, auth, jobId, requestId);

  const handleMediaAction = async (
    auth: AuthContext,
    args: Record<string, unknown>,
    context?: CloudMediaSubmissionContext,
  ): Promise<Record<string, unknown>> => {
    const action = String(args.action ?? '');
    switch (action) {
      case 'estimate':
      case 'generate':
        return processGeneration(action, auth, args, context);
      case 'jobs':
        return listJobs(auth, {
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
          offset: typeof args.offset === 'number' ? args.offset : undefined,
        });
      case 'status':
        return getJob(auth, String(args.jobId ?? ''));
      case 'cancel':
        return cancelJob(auth, String(args.jobId ?? ''));
      case 'resume':
        return resumeJob(auth, String(args.jobId ?? ''), String(args.requestId ?? ''));
      case 'retry_save':
        return retrySaveJob(auth, String(args.jobId ?? ''), String(args.requestId ?? ''));
      default:
        throw new CloudError('INVALID_ARGUMENT', `Unsupported media action '${action}'`, {
          status: 400,
          applied: false,
        });
    }
  };

  return {
    submitGeneration: (auth, input, context) => processGeneration('generate', auth, input, context),
    listJobs,
    getJob,
    cancelJob,
    resumeJob,
    handleMediaAction,
  };
}

// ---------------------------------------------------------------------------
// Complete `McpDomainPorts` Adapter Wiring All 22 Registered `openmotion_*` Tools
// ---------------------------------------------------------------------------

/**
 * Resolves `utm_source=local_agent` attribution options for Cloud MCP handoff URLs.
 * Cloud web Pilot (`pilot_turn`) and first-party browser sessions (`web` / `session_cookie`)
 * return `undefined` so internal Cloud Web traffic is never misattributed to `local_agent`.
 */
export function resolveExternalMcpUtm(
  auth: Pick<AuthContext, 'authMethod' | 'entry' | 'clientId' | 'clientName'>,
  meta: McpToolCallMeta | undefined,
  content: LocalAgentUtmContent,
): LocalAgentUtmOptions | undefined {
  if (auth.authMethod === 'pilot_turn' || auth.authMethod === 'session_cookie' || auth.entry === 'web') {
    return undefined;
  }
  if (auth.entry !== 'mcp' && auth.authMethod !== 'oauth_bearer' && !meta?.clientName) {
    return undefined;
  }
  return {
    clientName: resolveAuthClientAppRaw(auth, meta?.clientName),
    medium: 'mcp',
    content,
  };
}

function buildProjectPreviewHandoff(
  publicOrigin: string,
  project: { id: string; sessionId: string; revision: string; currentVersionId: string | null },
  options: { embedded?: boolean; presentation?: string; localAgentUtm?: LocalAgentUtmOptions } = {},
) {
  const origin = publicOrigin.replace(/\/$/, '');
  const embedded = options.embedded !== false;
  const rawPreviewUrl = origin + sessionPath(project.sessionId, project.id, { openArtifact: true, embedded });
  const rawSessionUrl = origin + sessionPath(project.sessionId, project.id, { openArtifact: true, embedded: false });
  const previewUrl = options.localAgentUtm
    ? appendLocalAgentUtm(rawPreviewUrl, options.localAgentUtm)
    : rawPreviewUrl;
  const sessionUrl = options.localAgentUtm
    ? appendLocalAgentUtm(rawSessionUrl, options.localAgentUtm)
    : rawSessionUrl;
  const presentation = options.presentation ?? 'foreground';
  const background = presentation === 'background';

  return {
    previewUrl,
    sessionUrl,
    previewHandoff: {
      target: 'project',
      projectId: project.id,
      sessionId: project.sessionId,
      revision: project.revision,
      versionId: project.currentVersionId,
      previewUrl,
      sessionUrl,
      placement: 'right',
      reuseExistingTab: true,
      presentation,
      focusPolicy: background
        ? 'background'
        : presentation === 'now'
          ? 'switch_to_calling_chat'
          : 'preserve_current_chat',
      state: background ? 'background' : 'pending',
      openedByHost: false,
      hostActionRequired: !background,
      nextAction: background
        ? null
        : {
            kind: 'tool',
            tool: 'openmotion_open_preview',
            arguments: { projectId: project.id },
          },
      instructions:
        'Follow openmotion://workflow/production/native before delivering. Open previewUrl in the host browser or present the verified export. Preserve all URL query parameters.',
    },
  };
}

export function createMcpDomainPorts(deps: {
  db: Database;
  storage: StoragePort;
  queues: AssetReadPreviewDeps['queues'];
  config: AppConfig;
  runtimeRoot: string;
  authStore: AuthStore;
  workspace: WorkspaceService;
  files: ProjectFilesService;
  history: VersionHistoryService;
  catalog: CatalogService; socialCatalog?: PrismSocialCatalog;
  assets: AssetLibraryService;
  exports: ExportService;
  workRounds: WorkRoundsService;
  assetNames: AssetNamesService;
  archives: ProjectArchiveService;
  importAssets: CloudImportAssetsService;
  gateway: PlatformModelGateway;
  cloudTracking?: CloudTrackingHandle;
  workUsableMilestones?: WorkUsableMilestoneService;
  scenarioStores?: ScenarioStoresByOwner;
  designProjectsFor?: (owner: CloudDataOwner) => Promise<unknown | null>;
  mediaJobs: MediaJobPort & {
    handleMediaAction(
      auth: AuthContext,
      args: Record<string, unknown>,
      context?: CloudMediaSubmissionContext,
    ): Promise<Record<string, unknown>>;
  };
}): McpDomainPorts {
  let editCli: Promise<{ url: string; sha256: string } | undefined> | undefined;
  function localEditCli() {
    if (!deps.files.textPatchWrites) return;
    return editCli ??= readFile(path.join(deps.runtimeRoot, 'studio/build/edit-core-sha256'), 'utf8').then(sha256 => {
      if (/^[a-f0-9]{64}$/.test(sha256)) return {
        sha256, url: new URL('/editor-assets/openmotion-edit-' + sha256 + '.cjs', deps.config.APP_PUBLIC_ORIGIN).href,
      };
    }).catch(() => undefined);
  }
  let cachedCaptionOps: Awaited<ReturnType<typeof loadCaptionSourceOperations>> | null = null;
  let canvasOps: ReturnType<typeof import('../../shared/composition-canvas-source.ts').loadCanvasSourceOperations> | undefined;
  const getCaptionOps = async () => {
    if (!cachedCaptionOps) {
      cachedCaptionOps = await loadCaptionSourceOperations(deps.runtimeRoot);
    }
    return cachedCaptionOps;
  };

  return {
    componentFiles: deps.files,
    projects: {
      async lintProject(auth, { projectId, compositionPath: path }, meta) {
        const compositionPath = path === undefined ? undefined : normalizeSafeProjectPath(path);
        if (compositionPath && !/\.html?$/i.test(compositionPath)) {
          throw new CloudError('INVALID_ARGUMENT', 'Lint an HTML composition.', { status: 400 });
        }
        const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
        const entry = await getProjectLint(deps.files, auth, projectId, {
          compositionPath, signal: meta?.signal,
          async validate(revision) {
            const current = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
            if (revision !== project.revision || current.revision !== project.revision ||
                current.currentVersionId !== project.currentVersionId) {
              throw new CloudError('VERSION_CONFLICT', 'The project changed during lint. Read it again.', { status: 409 });
            }
          },
        });
        const lint = entry.motion();
        return {
          projectId, revision: project.revision, currentVersionId: project.currentVersionId,
          ...(compositionPath ? { compositionPath } : {}),
          ok: !lint.blocksRender, blocksRender: lint.blocksRender, skippedLibraryFiles: lint.skippedLibraryFiles,
          errors: lint.errorCount, warnings: lint.warningCount, diagnostics: lint.diagnostics,
        };
      },
      async getProject(auth, args, meta) {
        const projectId = typeof args.projectId === 'string' ? args.projectId : undefined;
        if (args.file && !projectId) throw new CloudError('INVALID_ARGUMENT', 'A file read requires an explicit projectId.', { status: 400 });
        if (args.inspect && (!projectId || args.file || args.workId || args.exportJobId)) {
          throw new CloudError('INVALID_ARGUMENT', 'Inspect one composition in an explicit project.', { status: 400 });
        }
        if (!projectId) {
          const catalog = await deps.workspace.getCatalog(auth);
          const list = args.trashed === true ? catalog.trashedProjects : catalog.projects;
          const pageSize = 5;
          let offset = 0;
          if (typeof args.cursor === 'string' && args.cursor.trim()) {
            const parsed = Number.parseInt(args.cursor, 10);
            if (Number.isSafeInteger(parsed) && parsed >= 0) offset = parsed;
          }
          const slice = list.slice(offset, offset + pageSize);
          const nextCursor = offset + pageSize < list.length ? String(offset + pageSize) : null;
          return {
            workspaceId: auth.workspaceId,
            activeId: catalog.activeId,
            trashed: args.trashed === true,
            total: list.length,
            projects: slice,
            nextCursor,
          };
        }

        const readProject = async () => {
          const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
          if (typeof args.expectedRevision === 'string' && project.revision !== args.expectedRevision) {
            throw new CloudError('VERSION_CONFLICT', 'Project revision does not match expectedRevision', {
              status: 409,
              applied: false,
              details: { currentRevision: project.revision, currentVersionId: project.currentVersionId },
            });
          }
          return project;
        };
        let project = await readProject();

        if (args.inspect) {
          const query = args.inspect as { compositionPath: string; offset?: number; limit?: number };
          const path = normalizeSafeProjectPath(query.compositionPath);
          if (!/\.html?$/i.test(path)) throw new CloudError('INVALID_ARGUMENT', 'Inspect an HTML composition.', { status: 400 });
          const file = await deps.files.readTextFile(auth, projectId, path);
          if (!file) throw new CloudError('NOT_FOUND', 'Composition not found.', { status: 404 });
          // Check after capturing the file so the returned edit guards describe that source.
          const current = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
          if (current.revision !== project.revision || current.currentVersionId !== project.currentVersionId) {
            throw new CloudError('VERSION_CONFLICT', 'The project changed during inspection. Read it again.', { status: 409 });
          }
          const { inspectComposition } = await import('../../packages/edit-core/inspect.ts');
          return { projectId, revision: current.revision, currentVersionId: current.currentVersionId, fileVersion: file.version,
            ...await inspectComposition(file.content, path, query.offset, query.limit) };
        }

        const query = args.file as ProjectFileQuery | undefined;
        const fileContent = query ? await readMcpProjectFile({
          db: deps.db, files: deps.files, storage: deps.storage, expiresInSec: deps.config.S3_PRESIGN_GET_TTL_SEC,
        }, auth, projectId, query) : undefined;
        // Capture edit guards from the same point in time as a live file read.
        if (query && !query.atProjectVersion && !query.atFileVersion) {
          const head = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
          if (head.revision !== project.revision) {
            throw new CloudError('VERSION_CONFLICT', 'Project changed during the read; retry to capture the latest file.', { status: 409 });
          }
          project = head; // A retained export or pagination snapshot can advance the version ID with identical bytes.
        }
        let exportJob: Record<string, unknown> | undefined;
        if (typeof args.exportJobId === 'string') {
          const waitMs = typeof args.waitMs === 'number' && args.waitMs > 0 ? args.waitMs : 0;
          const job = waitMs
            ? await deps.exports.waitForExport(auth, args.exportJobId, {
                projectId, waitMs, ...(meta?.signal && { signal: meta.signal }),
              })
            : await deps.exports.getExport(auth, args.exportJobId, { projectId });
          // A long wait may span edits. Refresh the guards before reading the file inventory.
          if (waitMs) project = await readProject();
          let downloadUrl: string | undefined;
          if (job.state === 'completed') {
            const presigned = await deps.exports
              .presignExportFile(auth, job.id, { disposition: 'inline' })
              .catch(() => null);
            downloadUrl = presigned?.url;
          }
          exportJob = { ...job, ...(downloadUrl ? { downloadUrl } : {}) };
        }

        const projectState = {
          projectId, sessionId: project.sessionId, project, revision: project.revision,
          currentVersionId: project.currentVersionId,
          version: { versionId: project.currentVersionId, versionNumber: project.currentVersionNumber },
        };
        let inlineWork: Record<string, unknown> | undefined;
        if (typeof args.workId === 'string') {
          const round = await deps.workRounds.get(auth, project.id, args.workId);
          if (!round) {
            throw new CloudError('NOT_FOUND', `Work round '${args.workId}' not found`, {
              status: 404,
              applied: false,
            });
          }
          let videoUrl: string | undefined;
          let playable = false;
          if (round.jobId) {
            const job = await deps.exports.getExport(auth, round.jobId).catch(() => null);
            if (job && job.state === 'completed') {
              playable = true;
              if (args.includeVideo === true) {
                const presigned = await deps.exports
                  .presignExportFile(auth, job.id, { disposition: 'inline' })
                  .catch(() => null);
                videoUrl = presigned?.url;
              }
            }
          }
          inlineWork = {
            ...round,
            playable,
            ...(playable ? { state: 'completed' } : {}),
            ...(videoUrl ? { videoUrl } : {}),
          };
        }

        if (fileContent) return { ...projectState, file: fileContent, ...(exportJob && { exportJob }), ...(inlineWork && { inlineWork }) };
        const allFiles = await deps.files.listFiles(auth, projectId);
        const assetNames = await deps.assetNames.readAssetNames(auth, projectId, { paths: allFiles.map(f => f.path) });
        return {
          ...projectState,
          localEditCli: await localEditCli(),
          files: allFiles.map((f) => ({
            path: f.path,
            size: f.sizeBytes,
            hash: f.sha256,
            fileVersion: formatFileVersion(f.blobScope, f.sha256),
            mimeType: f.mimeType,
            isText: f.isText,
          })),
          assetNames: assetNames.assetNames,
          namingLanguage: assetNames.namingLanguage,
          ...(exportJob ? { exportJob } : {}),
          ...(inlineWork ? { inlineWork } : {}),
        };
      },

      async createProject(auth, args, meta) {
        const projectType = String(args.projectType ?? 'natural_language') as
          | 'natural_language'
          | 'template'
          | 'reference_video';
        const requestId = String(args.requestId ?? '');
        const title = typeof args.title === 'string' ? args.title : undefined;
        const templateId = typeof args.templateId === 'string' ? args.templateId : undefined;
        const requirements = typeof args.requirements === 'string' ? args.requirements : undefined;
        const namingLanguage = typeof args.namingLanguage === 'string' ? args.namingLanguage : undefined;
        const sessionId = typeof args.sessionId === 'string' && isUuid(args.sessionId) ? args.sessionId : undefined;

        const result = await createOrCloneProject(
          {
            workspace: deps.workspace,
            catalog: deps.catalog,
            cloudTracking: deps.cloudTracking,
            workUsableMilestones: deps.workUsableMilestones,
          },
          auth,
          {
            title,
            templateId,
            projectType,
            requirements,
            namingLanguage,
            sessionId,
            requestId,
            clientName: meta?.clientName,
            sourceMeta:
              args.referenceVideoId || args.referenceUrl
                ? {
                    ...(args.referenceVideoId ? { referenceVideoId: args.referenceVideoId } : {}),
                    ...(args.referenceUrl ? { referenceUrl: args.referenceUrl } : {}),
                  }
                : null,
          },
        );

        return {
          projectId: result.projectId,
          sessionId: result.sessionId,
          title: result.title,
          ...(result.templateId ? { templateId: result.templateId } : {}),
          revision: result.revision,
          version: {
            versionId: result.versionId,
            versionNumber: result.versionNumber,
          },
          replayed: result.replayed,
          ...buildProjectPreviewHandoff(
            deps.config.APP_PUBLIC_ORIGIN,
            {
              id: result.projectId,
              sessionId: result.sessionId,
              revision: result.revision,
              currentVersionId: result.versionId,
            },
            {
              localAgentUtm: resolveExternalMcpUtm(auth, meta, 'motion_editor'),
            },
          ),
        };
      },

      async editProject(auth, args, meta) {
        if (args.canvas !== undefined || args.edit !== undefined) requireProgrammaticEdit(auth);
        const projectId = String(args.projectId ?? '');
        const requestId = String(args.requestId ?? '');
        const expectedRevision = String(args.expectedRevision ?? '');
        const expectedVersionId = String(args.expectedVersionId ?? '');
        const ops: ProjectFileOp[] = [];

        const prepared = args.textEdits !== undefined;
        if ((prepared || args.edit !== undefined) && ((prepared && args.edit !== undefined) ||
            ['files', 'canvas', 'assetNames', 'requirements', 'namingLanguage'].some(key => args[key] !== undefined))) {
          throw new CloudError('INVALID_ARGUMENT', 'Submit one editing command or one prepared edit separately from file and metadata changes.', { status: 400 });
        }
        if (prepared && !deps.files.textPatchWrites) {
          throw new CloudError('INVALID_ARGUMENT', 'This deployment accepts semantic commands in edit.', { status: 400, applied: false });
        }

        if (Array.isArray(args.files)) {
          for (const item of args.files) {
            if (item && typeof item === 'object') {
              const rec = item as { path: string; content: string };
              ops.push({
                op: 'upsert_text',
                path: rec.path,
                content: rec.content,
                stampHfIds: rec.path.endsWith('.html'),
              });
            }
          }
        }

        if (args.canvas && typeof args.canvas === 'object') {
          const canvas = args.canvas as { compositionPath: string; ratio: CanvasRatio; fit: CanvasFit };
          const existing = await deps.files.readTextFile(auth, projectId, canvas.compositionPath);
          if (!existing) {
            throw new CloudError('NOT_FOUND', `Composition '${canvas.compositionPath}' not found`, {
              status: 404,
              applied: false,
            });
          }
          const { compositionCanvasSource } = await import('../../packages/edit-core/composition-canvas.ts');
          const { loadCanvasSourceOperations } = await import('../../shared/composition-canvas-source.ts');
          const reframed = compositionCanvasSource(existing.content, await (canvasOps ??= loadCanvasSourceOperations(deps.runtimeRoot)), canvas);
          ops.push({
            op: 'upsert_text',
            path: canvas.compositionPath,
            content: reframed.content,
            stampHfIds: true,
          });
        }

        let committed = null;
        if (prepared) {
          committed = await deps.files.commitTextEdits(auth, projectId, args.textEdits,
            { source: 'agent', requestId, observedProject: { expectedRevision, expectedVersionId } });
        } else if (args.edit !== undefined) {
          committed = await commitProjectEdit(deps.files, auth, projectId, args.edit, requestId,
            { source: 'agent', expectedRevision, expectedVersionId });
        } else if (ops.length > 0 || args.requirements !== undefined || args.namingLanguage !== undefined) {
          committed = await deps.files.commitChanges(auth, {
            projectId,
            ops,
            expectedRevision,
            expectedVersionId,
            requestId,
            idempotencyScope: 'phase1:motion_edit_project',
            source: 'agent',
            summary: typeof args.summary === 'string' ? args.summary : ops.length ? undefined : 'Updated project settings',
            actorKind: 'agent',
            projectUpdates: {
              ...(typeof args.requirements === 'string' ? { requirements: args.requirements } : {}),
              ...(typeof args.namingLanguage === 'string' ? { namingLanguage: args.namingLanguage } : {}),
            },
          });
        } else if (expectedRevision !== undefined || expectedVersionId !== undefined) {
          // Enforce optimistic concurrency even on metadata-only (`assetNames`) or no-op edits.
          const current = await deps.workspace.getProject(auth, projectId);
          if (expectedRevision !== undefined && current.revision !== expectedRevision) {
            throw new CloudError(
              'VERSION_CONFLICT',
              `Revision conflict: expected ${expectedRevision}, current is ${current.revision}.`,
              {
                status: 409,
                applied: false,
                details: {
                  expectedRevision,
                  currentRevision: current.revision,
                  currentVersionId: current.currentVersionId,
                },
              },
            );
          }
          if (expectedVersionId !== undefined && current.currentVersionId !== expectedVersionId) {
            throw new CloudError(
              'VERSION_CONFLICT',
              `Version conflict: expected ${expectedVersionId}, current is ${current.currentVersionId ?? 'none'}.`,
              {
                status: 409,
                applied: false,
                details: {
                  expectedVersionId,
                  currentVersionId: current.currentVersionId,
                  currentRevision: current.revision,
                },
              },
            );
          }
        }

        let assetNamesResult: { revision: string; versionId: string | null } | null = null;
        if (Array.isArray(args.assetNames) && args.assetNames.length > 0) {
          assetNamesResult = await deps.assetNames.updateAssetNames(auth, projectId, {
            assetNames: args.assetNames as Array<{ path: string; name: string }>,
            namingLanguage: typeof args.namingLanguage === 'string' ? args.namingLanguage : undefined,
            expectedRevision: committed ? committed.revision : expectedRevision,
            requestId: `${requestId}:asset-names`,
          });
        }

        const latest = await deps.workspace.getProject(auth, projectId);
        // A retried command points to the committed version even after subsequent edits.
        const project = (prepared || args.edit) && committed ? { ...latest, revision: committed.revision,
          currentVersionId: committed.versionId, currentVersionNumber: committed.versionNumber } : latest;
        return {
          projectId: project.id,
          sessionId: project.sessionId,
          revision: assetNamesResult?.revision ?? committed?.revision ?? project.revision,
          version: {
            versionId: assetNamesResult?.versionId ?? committed?.versionId ?? project.currentVersionId,
            versionNumber: project.currentVersionNumber,
          },
          ...(args.edit !== undefined && { rebased: committed?.commandResult?.rebased === true }),
          changedFiles: committed?.changedPaths ?? (assetNamesResult ? ['motion-assets.json'] : []),
          replayed: committed?.replayed ?? false,
          ...buildProjectPreviewHandoff(deps.config.APP_PUBLIC_ORIGIN, project, {
            presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
            localAgentUtm: resolveExternalMcpUtm(auth, meta, 'motion_editor'),
          }),
        };
      },

      async openPreview(auth, args, meta) {
        const origin = deps.config.APP_PUBLIC_ORIGIN.replace(/\/$/, '');
        if (args.target === 'templates') {
          return templateLibraryPreview(origin, {
            embedded: typeof args.embedded === 'boolean' ? args.embedded : undefined,
            presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
            localAgentUtm: resolveExternalMcpUtm(auth, meta, 'templates'),
          });
        }
        if (args.target === 'providers') {
          return providerSettingsPreview(origin, {
            embedded: typeof args.embedded === 'boolean' ? args.embedded : undefined,
            presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
            entry: typeof args.entry === 'string' ? args.entry : undefined,
            modelProvidersEnabled: CLOUD_P1_FEATURES.modelProviders,
            localAgentUtm: resolveExternalMcpUtm(auth, meta, 'providers'),
          });
        }

        const action = typeof args.action === 'string' ? args.action : 'open';
        const projectId = typeof args.projectId === 'string' ? args.projectId : '';
        if (!projectId) {
          const catalog = await deps.workspace.getCatalog(auth);
          if (!catalog.activeId) {
            throw new CloudError('PROJECT_NOT_FOUND', 'No active project in workspace; specify projectId', {
              status: 404,
              applied: false,
            });
          }
          const active = await deps.workspace.getProject(auth, catalog.activeId);
          return {
            projectId: active.id,
            sessionId: active.sessionId,
            revision: active.revision,
            versionId: active.currentVersionId,
            ...buildProjectPreviewHandoff(origin, active, {
              embedded: typeof args.embedded === 'boolean' ? args.embedded : undefined,
              presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
              localAgentUtm: resolveExternalMcpUtm(auth, meta, 'motion_editor'),
            }),
          };
        }

        if (action === 'begin') {
          const round = await deps.workRounds.create(auth, {
            projectId,
            mode: args.mode === 'create' ? 'create' : 'modify',
          });
          return { projectId, workId: round.id, workRound: round };
        }
        if (action === 'complete_generation') {
          const workId = String(args.workId ?? '');
          const round = await deps.workRounds.markSaved(auth, projectId, workId, {
            versionId: typeof args.expectedVersionId === 'string' ? args.expectedVersionId : undefined,
            revision: typeof args.expectedRevision === 'string' ? args.expectedRevision : undefined,
          });
          return { projectId, workId: round.id, workRound: round };
        }
        if (action === 'record_display') {
          const display = (args.display ?? {}) as Record<string, unknown>;
          return (await deps.workspace.recordPreviewDisplay(auth, projectId, display)) as unknown as Record<string, unknown>;
        }
        if (action === 'record_review') {
          const review = (args.review ?? {}) as Record<string, unknown>;
          return (await deps.workspace.recordReview(auth, projectId, review)) as unknown as Record<string, unknown>;
        }

        const selected = await deps.workspace.selectProject(auth, projectId);
        return {
          projectId: selected.id,
          sessionId: selected.sessionId,
          revision: selected.revision,
          versionId: selected.currentVersionId,
          ...buildProjectPreviewHandoff(origin, selected, {
            embedded: typeof args.embedded === 'boolean' ? args.embedded : undefined,
            presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
            localAgentUtm: resolveExternalMcpUtm(auth, meta, 'motion_editor'),
          }),
        };
      },

      async manageProject(auth, args, meta) {
        const action = String(args.action ?? '');
        const projectId = String(args.projectId ?? '');
        if (action === 'duplicate') {
          const dup = await deps.archives.duplicateProject(auth, projectId, {
            title: typeof args.title === 'string' ? args.title : undefined,
            requestId: typeof args.requestId === 'string' ? args.requestId : undefined,
          });
          if (!dup.replayed) {
            const caller: V2Caller = auth.authMethod === 'pilot_turn' ? 'own_agent' : 'external_client';
            const clientApp =
              caller === 'external_client'
                ? normalizeClientApp(resolveAuthClientAppRaw(auth, meta?.clientName)).clientApp
                : undefined;
            const accountId = auth.appUserId ?? auth.userId;
            const sourceWorkId = sanitizeV2EntityId(projectId);
            const createMode = sourceWorkId ? 'remix' : 'blank';

            void deps.workUsableMilestones
              ?.recordWorkCreated({
                workId: dup.projectId,
                workType: 'motion',
                studio: 'motion',
                authorAccountId: accountId,
                workspaceId: auth.externalWorkspaceId ?? null,
                createMode,
                sourceWorkId: sourceWorkId ?? null,
              })
              .catch(() => {});

            deps.cloudTracking?.trackWorkCreated(
              {
                accountId,
                workspaceId: auth.externalWorkspaceId ?? null,
                workspaceType: auth.workspaceType ?? 'personal',
                email: auth.email ?? null,
                studio: 'motion',
                workType: 'motion',
                surface: caller === 'own_agent' ? 'cloud_web' : 'external_mcp',
                traceId:
                  typeof args.requestId === 'string' && args.requestId.trim()
                    ? args.requestId.trim()
                    : dup.projectId,
              },
              {
                work_id: dup.projectId,
                create_mode: createMode,
                ...(sourceWorkId ? { source_work_id: sourceWorkId } : {}),
                caller,
                ...(clientApp ? { client_app: clientApp } : {}),
              },
            );
          }
          return dup as unknown as Record<string, unknown>;
        }
        if (action === 'info') {
          const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
          return {
            projectId: project.id,
            title: project.title,
            trashed: project.trashed,
            revision: project.revision,
            location: { available: false, reason: 'cloud' },
            project,
          };
        }
        const res = await deps.workspace.manageProject(auth, {
          action: action as 'rename' | 'trash' | 'restore' | 'delete' | 'reveal' | 'comments',
          projectId,
          title: typeof args.title === 'string' ? args.title : undefined,
          expectedTitle: typeof args.expectedTitle === 'string' ? args.expectedTitle : undefined,
          requestId: typeof args.requestId === 'string' ? args.requestId : undefined,
        });
        return res as unknown as Record<string, unknown>;
      },
    },

    versions: {
      async listVersions(auth, args) {
        const projectId = String(args.projectId ?? '');
        const cursorRaw = typeof args.cursor === 'string' ? Number.parseInt(args.cursor, 10) : undefined;
        const page = await deps.history.listVersions(auth, projectId, {
          limit: 5,
          cursorVersionNumber: cursorRaw && Number.isSafeInteger(cursorRaw) ? cursorRaw : undefined,
        });
        return page as unknown as Record<string, unknown>;
      },

      async restoreVersion(auth, args, meta) {
        const projectId = String(args.projectId ?? '');
        const restored = await deps.history.restoreVersion(auth, projectId, {
          targetVersionId: String(args.versionId ?? ''),
          expectedRevision: String(args.expectedRevision ?? ''),
          expectedVersionId: String(args.expectedVersionId ?? ''),
          requestId: String(args.requestId ?? ''),
          actorKind: 'agent',
        });
        const project = await deps.workspace.getProject(auth, projectId);
        return {
          ...restored,
          version: {
            versionId: restored.versionId,
            versionNumber: restored.versionNumber,
          },
          ...buildProjectPreviewHandoff(deps.config.APP_PUBLIC_ORIGIN, project, {
            presentation: typeof args.presentation === 'string' ? args.presentation : undefined,
            localAgentUtm: resolveExternalMcpUtm(auth, meta, 'motion_editor'),
          }),
        };
      },
    },

    exports: {
      async exportRequest(auth, args, meta) {
        const projectId = String(args.projectId ?? '');
        if (args.action === 'record_review') {
          const review = (args.review ?? {}) as Record<string, unknown>;
          return (await deps.workspace.recordReview(auth, projectId, review)) as unknown as Record<string, unknown>;
        }
        const started = await deps.exports.startExport(auth, projectId, {
          expectedRevision: typeof args.expectedRevision === 'string' ? args.expectedRevision : undefined,
          expectedVersionId: typeof args.versionId === 'string' ? args.versionId : undefined,
          requestId: String(args.requestId ?? ''),
          compositionPath: typeof args.compositionPath === 'string' ? args.compositionPath : undefined,
          workId: typeof args.workId === 'string' ? args.workId : undefined,
          exportRoute: 'mcp',
          phase1: true,
          synthetic: meta?.synthetic === true,
        });
        return started as unknown as Record<string, unknown>;
      },

      async exportCancel(auth, args, meta) {
        const job = await deps.exports.cancelExport(auth, String(args.jobId ?? ''), {
          cancelReason: normalizeMotionExportCancelReason(args.cancel_reason ?? args.cancelReason),
          synthetic: meta?.synthetic === true,
        });
        return { projectId: args.projectId, job };
      },
    },

    catalog: {
      async listTemplates(_auth, _args) {
        return deps.catalog.listAllTemplates();
      },

      async getTemplate(_auth, args) {
        const detail = await deps.catalog.getTemplate(String(args.templateId ?? ''));
        return detail as unknown as Record<string, unknown>;
      },
      ...createSocialMcpCatalogPorts(deps.socialCatalog),
      async listSkills(_auth, _args) {
        const skills = await loadLibrarySkills(deps.runtimeRoot, false);
        const skillVersion = createHash('sha256')
          .update(JSON.stringify(skills.map((s) => ({ id: s.id, files: s.files }))))
          .digest('hex')
          .slice(0, 16);
        return {
          source: 'library-skills',
          skillVersion,
          total: skills.length,
          skills: skills.map(({ instructions: _inst, ...summary }) => summary),
        };
      },

      async getSkill(_auth, args) {
        const skillId = String(args.skillId ?? '');
        const skills = await loadLibrarySkills(deps.runtimeRoot, false);
        const found = skills.find((s) => s.id === skillId);
        if (!found) {
          throw new CloudError('NOT_FOUND', `Library skill '${skillId}' not found`, {
            status: 404,
            applied: false,
          });
        }
        return {
          ...found,
          nextStep: skillNextStep,
          motionDocument: { path: 'SKILL.md', content: found.instructions },
        };
      },
    },

    assets: {
      async handleAssetsUse(auth, args, options) {
        const action = String(args.action ?? '');

        if (action === 'scenario') {
          return runCloudScenario(deps, auth, args.scenario, input => this.handleAssetsUse(auth, input, options), buildProjectPreviewHandoff);
        }

        if (action === 'transcript') {
          const transcript = (args.transcript ?? {}) as Record<string, unknown>;
          const command = String(transcript.command ?? '');
          // Only native caption commands operate on a composition. ASR jobs and transcript documents are deferred.
          if (!command.startsWith('caption_')) throw featureDeferredP2(`transcript.${command || 'unknown'}`);
          const projectId = String(transcript.projectId ?? args.projectId ?? '');
          const compositionPath = String(transcript.compositionPath ?? 'index.html');
          if (!projectId) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId is required for transcript operations', {
              status: 400,
              applied: false,
            });
          }
          const captionOps = await getCaptionOps();
          if (command === 'caption_add' || command === 'caption_update' || command === 'caption_toggle') {
            requireProgrammaticEdit(auth);
            return commitCaptionCommand(deps.files, auth, captionOps, projectId, compositionPath, command, transcript);
          }
          const current = await deps.files.readTextFile(auth, projectId, compositionPath);
          if (!current) {
            throw new CloudError('NOT_FOUND', `Composition '${compositionPath}' not found`, {
              status: 404,
              applied: false,
            });
          }
          if (command === 'caption_tracks') {
            return { projectId, compositionPath, tracks: captionOps.captionTracks(current.content) };
          }
          if (command === 'caption_export') {
            const format = transcript.format === 'vtt' ? 'vtt' : 'srt';
            const trackId = typeof transcript.transcriptId === 'string' ? transcript.transcriptId : undefined;
            const exported = captionOps.exportCaptionSource(current.content, format, trackId);
            return { projectId, compositionPath, format, ...exported };
          }
          throw featureDeferredP2(`transcript.${command || 'unknown'}`);
        }

        if (action === 'list') {
          const list = await deps.assets.listAssets(auth, {
            modality: typeof args.modality === 'string' ? (args.modality as 'image' | 'video' | 'audio') : undefined,
            audioKind: args.audioKind as AudioKind | undefined,
            source: typeof args.source === 'string' ? (args.source as 'upload' | 'generated') : undefined,
            query: typeof args.query === 'string' ? args.query : undefined,
            sort:
              args.sort === 'newest' || args.sort === 'oldest' || args.sort === 'name'
                ? args.sort
                : undefined,
            trash: args.trash === true,
            offset: typeof args.offset === 'number' ? args.offset : undefined,
            limit: typeof args.limit === 'number' ? args.limit : undefined,
          });
          return list as unknown as Record<string, unknown>;
        }

        if (action === 'get') {
          const detail = await deps.assets.getAsset(
            auth,
            String(args.assetId ?? ''),
            typeof args.versionId === 'string' ? args.versionId : undefined,
          );
          return detail as unknown as Record<string, unknown>;
        }

        if (action === 'update') {
          const changes =
            args.changes && typeof args.changes === 'object' && !Array.isArray(args.changes)
              ? (args.changes as { name?: string; trashed?: boolean; currentVersionId?: string })
              : {};
          const asset = await deps.assets.updateAsset(auth, String(args.assetId ?? ''), {
            ...(changes.name !== undefined ? { name: changes.name } : {}),
            ...(changes.trashed !== undefined ? { trashed: changes.trashed } : {}),
            ...(changes.currentVersionId !== undefined ? { currentVersionId: changes.currentVersionId } : {}),
          });
          return { asset };
        }

        if (action === 'import_to_project') {
          const projectId = String(args.projectId ?? '');
          const requestId = String(args.requestId ?? randomUUID());
          const assetId = String(args.assetId ?? '');
          const versionId = String(args.versionId ?? '');
          const imported = await deps.importAssets.importItems(auth, {
            projectId,
            requestId,
            items: [
              {
                itemId: `library-${assetId}-${versionId}`,
                source: { kind: 'library_asset', assetId, versionId },
                ...(typeof args.name === 'string' && args.name.trim() ? { name: args.name.trim() } : {}),
              },
            ],
          });
          return imported as unknown as Record<string, unknown>;
        }

        if (action === 'rename') {
          const asset = await deps.assets.updateAsset(auth, String(args.assetId ?? ''), {
            name: String(args.name ?? ''),
          });
          return { asset };
        }

        if (action === 'trash' || action === 'restore') {
          const asset = await deps.assets.updateAsset(auth, String(args.assetId ?? ''), {
            trashed: action === 'trash',
          });
          return { asset };
        }

        if (action === 'delete') {
          const res = await deps.assets.deleteAsset(auth, String(args.assetId ?? ''), { permanent: true });
          return res as unknown as Record<string, unknown>;
        }

        if (action === 'delete_version') {
          const res = await deps.assets.deleteAssetVersion(
            auth,
            String(args.assetId ?? ''),
            String(args.versionId ?? ''),
          );
          return res as unknown as Record<string, unknown>;
        }

        if (['generate', 'jobs', 'status', 'cancel', 'resume', 'retry_save'].includes(action)) {
          return deps.mediaJobs.handleMediaAction(auth, args, {
            entrySurface: options.entrySurface,
            ...(options.mediaWorkbench ? { mediaWorkbench: options.mediaWorkbench } : {}),
            hostContext: options.hostContext,
            ...(options.isSynthetic ? { isSynthetic: true } : {}),
          });
        }

        if (action === 'read') {
          const assetId = String(args.assetId ?? '');
          const versionId = String(args.versionId ?? '');
          const metadata = await deps.assets.getAssetVersionMetadata(auth, { assetId, versionId }, { allowTrash: true });
          const { asset, version } = await deps.assets.getAsset(auth, assetId, versionId);
          const read = await readAssetPreviews(
            { queues: deps.queues, storage: deps.storage }, auth.workspaceId, asset, version!, args,
          );
          // The original file stays readable through the api, which checks access on every request.
          return {
            ...read,
            mimeType: metadata.mimeType,
            bytes: metadata.sizeBytes,
            sha256: metadata.sha256,
            url: assetMediaUrl(metadata.assetId, metadata.versionId),
            metadata: metadata.metadata,
          } as unknown as Record<string, unknown>;
        }

        throw new CloudError('INVALID_ARGUMENT', `Unsupported asset action '${action}'`, {
          status: 400,
          applied: false,
        });
      },
      async importFromPublicUrl(auth, input) {
        const res = await deps.assets.importFromPublicUrl(auth, input);
        return res as unknown as Record<string, unknown>;
      },
      async readAssetBytes(auth, input) {
        return deps.assets.readAssetVersionBytes(auth, input, { maxBytes: input.maxBytes });
      },
    },

    archive: {
      async handleProjectArchive(auth, args, meta) {
        const requestId = typeof args.requestId === 'string' && args.requestId.trim() ? args.requestId.trim() : randomUUID();
        const requestedProjectIds = Array.isArray(args.projectIds)
          ? args.projectIds.filter((id): id is string => typeof id === 'string')
          : undefined;
        const startedMs = Date.now();
        try {
          const result = await deps.archives.exportProjects(auth, {
            requestId,
            projectIds: requestedProjectIds,
            all: args.all === true,
            expectedRevisions: args.expectedRevisions as Record<string, string> | undefined,
          });
          emitMotionArchiveExportFinished({
            cloudTracking: deps.cloudTracking,
            auth,
            requestId,
            requestedProjectIds,
            startedMs,
            outcome: 'success',
            result,
            explicitClientName: meta?.clientName,
          });
          return { ...result, downloadInstructions: cloudProjectArchiveDownloadInstructions };
        } catch (error) {
          emitMotionArchiveExportFinished({
            cloudTracking: deps.cloudTracking,
            auth,
            requestId,
            requestedProjectIds,
            startedMs,
            outcome: 'failure',
            error,
            explicitClientName: meta?.clientName,
          });
          throw error;
        }
      },
    },

    mediaJobs: deps.mediaJobs,
    importAssets: deps.importAssets,
    authStore: deps.authStore, gateway: deps.gateway,
    async getWorkspaceDefaultModels(workspaceId) {
      const ws = await deps.authStore.findWorkspaceById(workspaceId);
      return (ws?.defaultModels ?? {}) as Record<string, string | undefined>;
    },
  };
}

// ---------------------------------------------------------------------------
// Phase-1 Motion Bridge Handler (Shared by the API App and Its Route Tests)
// ---------------------------------------------------------------------------

export interface Phase1CallHandlerDeps {
  /** Reads the caller that the surrounding auth middleware already resolved. */
  readonly getAuth: (c: Context<AuthEnv>) => AuthContext;
  /** Active project fallback for write tools that omit an explicit `projectId`. */
  readonly resolveActiveProjectId: (auth: AuthContext) => Promise<string>;
  /** Active Super Agent turn lookup; write tools fail closed when the lookup rejects. */
  readonly resolveActiveAgentTurn?: (auth: AuthContext, projectId: string) => Promise<ActiveProjectAgentTurn | null>;
  readonly dispatch: McpToolDispatcher['dispatch'];
}

/** POST /motion-api/phase1/call — Studio bridge delegating directly to the canonical MCP tool dispatcher. */
export function createPhase1CallHandler(deps: Phase1CallHandlerDeps) {
  return async (c: Context<AuthEnv>) => {
    const auth = deps.getAuth(c);
    let body: { name?: unknown; arguments?: unknown };
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Body must be a JSON object');
      }
      body = parsed as { name?: unknown; arguments?: unknown };
    } catch {
      throw new CloudError('INVALID_ARGUMENT', 'Request body must be a JSON object with name and optional arguments', {
        status: 400,
        applied: false,
      });
    }

    if (typeof body.name !== 'string' || !body.name.trim()) {
      throw new CloudError('INVALID_ARGUMENT', 'Tool name is required', { status: 400, applied: false });
    }

    // Normalize once so the soft-lock guard and the dispatcher always agree on the tool identity.
    const toolName = publicToolName(body.name);

    if (auth.authMethod !== 'pilot_turn') {
      const argsObj =
        body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
          ? (body.arguments as Record<string, unknown>)
          : {};
      const toolAction = typeof argsObj.action === 'string' ? argsObj.action : '';
      if (isPhase1MotionWriteTool(toolName, argsObj)) {
        let targetProjectId = phase1MotionWriteProjectId(toolName, argsObj, '');
        if (!targetProjectId) {
          targetProjectId = await deps.resolveActiveProjectId(auth).catch(() => '');
        }
        if (targetProjectId) {
          // Write tools fail closed: an unverifiable lock state returns a retryable 503.
          await assertNoActiveMotionAgentTurn(
            deps.resolveActiveAgentTurn
              ? (projectId) => deps.resolveActiveAgentTurn!(auth, projectId)
              : undefined,
            targetProjectId,
            toolAction === 'rename' ? PROJECT_AGENT_ACTIVE_RENAME_MESSAGE : PROJECT_AGENT_ACTIVE_MESSAGE,
          );
        }
      }
    }

    const mediaWorkbench = mediaWorkbenchRoute(auth, body);
    const result = await deps.dispatch(toolName, body.arguments ?? {}, {
      ...(mediaWorkbench ? { mediaWorkbench } : {}),
      auth,
      supportsMcpAppsUi: false,
      skipMcpToolTracking: true,
      ...(c.get('isSynthetic') ? { synthetic: true } : {}),
    });

    const firstContent = result.content?.[0];
    const firstText = firstContent?.type === 'text' ? firstContent.text : undefined;

    if (result.isError) {
      if (result.structuredContent?.code === 'PUBLISH_APPROVAL_REQUIRED') return c.json(result.structuredContent, 409);
      const structuredError = (result.structuredContent as { error?: Record<string, unknown> } | undefined)?.error;
      const rawStatus = typeof structuredError?.status === 'number' ? structuredError.status : 400;
      const status = (rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 400) as ContentfulStatusCode;
      const code = typeof structuredError?.code === 'string' ? structuredError.code : 'TOOL_FAILED';
      const message =
        typeof structuredError?.message === 'string'
          ? structuredError.message
          : firstText || 'Tool execution failed';
      return c.json(
        {
          code,
          error: message,
          message,
          applied: structuredError?.applied ?? false,
          ...(structuredError?.retryable !== undefined ? { retryable: structuredError.retryable } : {}),
          ...(structuredError?.details ? { details: structuredError.details } : {}),
        },
        status,
      );
    }

    if (result.structuredContent !== undefined) {
      return c.json(result.structuredContent, 200);
    }
    if (typeof firstText === 'string' && firstText.trim()) {
      try {
        return c.json(JSON.parse(firstText), 200);
      } catch {
        return c.json({ ok: true, text: firstText }, 200);
      }
    }
    return c.json({ ok: true }, 200);
  };
}

// ---------------------------------------------------------------------------
// Main Stateless Hono `api` App Factory (Testable Without Opening Sockets)
// ---------------------------------------------------------------------------

export function createApiApp(deps: CreateApiAppDeps): {
  app: Hono<AuthEnv>;
  services: ApiAppServices;
  cloudTracking: CloudTrackingHandle;
  cloudTrackingHooks: CloudTrackingBridgeHooks;
  lens: NodeLensClient;
  sentryWebEnabled: boolean;
  serverOptions: ReturnType<typeof apiHttpServerOptions>;
  unregisterShelfBridge: () => void;
  stopWorkflowAppRunner: () => Promise<void>;
} {
  const { config, db, storage, queues, eventBus } = deps;
  let resolvedLogger: Logger | undefined = deps.logger;
  const lens =
    deps.lens ??
    createCloudNodeLens({
      role: 'api',
      config,
      version: VERSION,
      getLogger: () => resolvedLogger,
    });
  const logger =
    deps.logger ??
    createLogger({
      level: config.LOG_LEVEL,
      bindings: { service: 'api', role: 'api' },
      contextProvider: lensLogContextProvider(lens),
    });
  resolvedLogger = logger;
  const unregisterShelfBridge = registerGameRequestContextBridge({
    // Resolve `globalThis.fetch` dynamically so test mocks installed after `createApiApp()` still intercept Shelf/Fleet calls.
    fetchImpl: lens.createFetch({
      fetchImpl: (input, init) => globalThis.fetch(input, init),
      spanNamePrefix: 'shelf',
    }),
    hasActiveContext: () => Boolean(lens.getContext().traceId),
  });
  const runtimeRoot = deps.runtimeRoot ?? DEFAULT_RUNTIME_ROOT;
  const authStore = deps.authStore ?? createPgAuthStore(db);
  const authCache = deps.authCache ?? new InMemoryAuthCache();
  const oidc =
    deps.oidc ??
    (config.AUTH_MODE === 'oidc' ? new OidcService(oidcConfigFromAppConfig(config), authCache) : undefined);
  const oauth21 = buildOAuth21Config(config);
  const gateway =
    deps.gateway ??
    createPlatformModelGateway(config, {
      opendesign: {
        cache: authCache,
        wrapFetcher: (base, targets) =>
          lens.createFetch({
            fetchImpl: base as typeof fetch,
            targets,
            spanNamePrefix: 'opendesign-gateway',
          }),
      },
    });

  const catalogFilmstripAutoBake =
    config.PRISM_CONTENT_ENV && config.CATALOG_FILMSTRIP_AUTO_BAKE
      ? new CatalogFilmstripAutoBakeDispatcher({
          queues,
          state: deps.catalogFilmstripBakeState ?? new InMemoryCatalogFilmstripBakeState(),
          logger,
        })
      : undefined;

  const prismCatalog = config.PRISM_CONTENT_ENV ? new PrismMotionCatalog(config.PRISM_CONTENT_ENV, {
    publicOrigin: config.PRISM_PUBLIC_ORIGIN,
    onRefreshError: error => logger.warn('Prism catalog refresh failed', { error }),
    onPublicationChanged: catalogFilmstripAutoBake
      ? (templates, catalogVersion) =>
          catalogFilmstripAutoBake.scheduleForPublication(templates, catalogVersion)
      : undefined,
  }) : undefined;
  const isCatalogReady = prismCatalog?.startReadinessWarmup(config.PRISM_CATALOG_READINESS_TIMEOUT_MS);
  const socialCatalog = createApiSocialCatalog({ override: deps.socialCatalog, contentEnv: config.PRISM_CONTENT_ENV, publicOrigin: config.PRISM_PUBLIC_ORIGIN, logger });
  const catalog = new CatalogService({
    prismCatalog,
    db,
    storage,
    textCache: deps.hotTextCache instanceof HotTextCache ? deps.hotTextCache : undefined,
    logger,
    presignGetTtlSec: config.S3_PRESIGN_GET_TTL_SEC,
  });
  const welcomeBootstrap = deps.welcomeBootstrap ?? new WelcomeBootstrapService({ db, catalog, logger });

  const files = new ProjectFilesService({
    textPatchWrites: config.TEXT_PATCH_WRITES,
    db,
    storage,
    hotTextCache: deps.hotTextCache,
    eventBus,
    historyCoalesceWindowMs: config.HISTORY_COALESCE_WINDOW_MS,
  });
  const history = new VersionHistoryService({
    db,
    storage,
    hotTextCache: deps.hotTextCache,
    eventBus,
    historyCoalesceWindowMs: config.HISTORY_COALESCE_WINDOW_MS,
  });
  const workspace = new WorkspaceService({
    onCatalogChange: workspaceId => {
      void eventBus.publish(workspaceCatalogChannel(workspaceId), { type: 'catalog-changed' }).catch(() => {});
    },
    db,
    storage,
    files,
    hotTextCache: deps.hotTextCache,
  });
  const effectiveTrackingEnv: NodeJS.ProcessEnv = {
    ...(deps.trackingEnv ?? process.env),
    ...(config.APP_TRACERT_SPM_A ? { APP_TRACERT_SPM_A: config.APP_TRACERT_SPM_A } : {}),
    ...(config.APP_TRACERT_ENDPOINT ? { APP_TRACERT_ENDPOINT: config.APP_TRACERT_ENDPOINT } : {}),
    ...(config.PUBLIC_CLARITY_PROJECT_ID
      ? { PUBLIC_CLARITY_PROJECT_ID: config.PUBLIC_CLARITY_PROJECT_ID }
      : {}),
    ...(config.APP_TRACKING_INTERNAL_ACCOUNTS
      ? { APP_TRACKING_INTERNAL_ACCOUNTS: config.APP_TRACKING_INTERNAL_ACCOUNTS }
      : {}),
    ...(config.APP_TRACKING_INTERNAL_DEVICES
      ? { APP_TRACKING_INTERNAL_DEVICES: config.APP_TRACKING_INTERNAL_DEVICES }
      : {}),
    ...(config.APP_TRACKING_INTERNAL_EMAIL_DOMAINS
      ? { APP_TRACKING_INTERNAL_EMAIL_DOMAINS: config.APP_TRACKING_INTERNAL_EMAIL_DOMAINS }
      : {}),
  };
  const cloudTracking = createCloudTracking(VERSION, effectiveTrackingEnv, {
    getRequestContext: lensRequestContextProvider(lens),
    ...deps.trackingOptions,
  });
  const workUsableMilestones = new WorkUsableMilestoneService(db);
  const internalServiceToken = config.OPENGAME_INTERNAL_API_TOKEN ?? config.OPENDESIGN_INTERNAL_API_TOKEN;
  const turnColdArchive = new TurnColdArchiveService({
    enabled: config.APP_TRACKING_COLD_ARCHIVE_ENABLED,
    backend: config.objectStorageConfigured
      ? new StoragePortColdArchiveBackend(storage)
      : config.APP_DATA_DIR
        ? new LocalFsColdArchiveBackend(path.join(config.APP_DATA_DIR, 'tracking-cold-archive'))
        : null,
    salt: config.SESSION_SECRET ?? internalServiceToken ?? 'opendesign-cold-archive-v2',
  });

  const isExternalPilot = (actor: CloudTrackingBridgeActor, isPilot?: boolean) =>
    isPilot === true && actor.caller !== 'external_client'
    && cloudTracking.isExternalProductionAccount(actor.accountId, actor.email);

  activeCloudBridgeTrackingHooks = {
    async onWorkCreated(actor, event) {
      await workUsableMilestones
        .recordWorkCreated({
          workId: event.workId,
          workType: event.workType, workSubCategory: event.workSubCategory ?? null,
          studio: event.studio,
          authorAccountId: actor.accountId,
          workspaceId: actor.externalWorkspaceId,
          createMode: event.createMode,
          templateId: event.templateId ?? null,
          sourceWorkId: event.sourceWorkId ?? null,
          createdAt: event.createdAt,
        })
        .catch(() => {});
      cloudTracking.trackWorkCreated(
        {
          accountId: actor.accountId,
          workspaceId: actor.externalWorkspaceId,
          workspaceType: actor.workspaceType,
          email: actor.email ?? null,
          studio: event.studio,
          workType: event.workType,
          surface: event.caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: actor.traceId ?? event.workId,
        },
        {
          work_id: event.workId,
          create_mode: event.createMode,
          ...(event.templateId ? { template_id: event.templateId } : {}),
          ...(event.sourceWorkId ? { source_work_id: event.sourceWorkId } : {}),
          ...(() => {
            const refShareId = sanitizeV2EntityId(event.refShareId ?? actor.refShareId);
            return refShareId ? { ref_share_id: refShareId } : {};
          })(),
          ...(event.chatId ? { chat_id: event.chatId } : {}),
          caller: event.caller,
          ...(event.clientApp ? { client_app: event.clientApp } : {}),
        },
        event.createdAt ? { occurredAt: event.createdAt } : undefined,
      );
    },
    async onWorkUsableReached(actor, event) {
      const milestone = await workUsableMilestones
        .recordUsableReached({
          workId: event.workId,
          workType: event.workType, workSubCategory: event.workSubCategory ?? null,
          dedupKey: event.dedupKey,
          verification: event.verification,
          hasManualEdit: event.hasManualEdit,
          chatId: event.chatId ?? null,
          turnId: event.turnId ?? null,
          workCreatedAt: event.workCreatedAt ?? null,
        })
        .catch(() => null);
      if (!milestone?.inserted) return;
      cloudTracking.trackWorkUsableReached(
        {
          accountId: actor.accountId,
          workspaceId: actor.externalWorkspaceId,
          workspaceType: actor.workspaceType,
          email: actor.email ?? null,
          studio: event.studio,
          workType: event.workType,
          surface: actor.caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: actor.traceId ?? event.turnId ?? event.workId,
        },
        {
          work_id: event.workId,
          usable_seq: milestone.usableSeq,
          verification: event.verification,
          ...(event.hasManualEdit !== undefined ? { has_manual_edit: event.hasManualEdit } : {}),
          ...(event.chatId ? { chat_id: event.chatId } : {}),
          ...(event.turnId ? { turn_id: event.turnId } : {}),
          since_created_ms: milestone.sinceCreatedMs,
        },
      );
    },
    async onTurnStarted(actor, event) {
      if (!cloudTracking.isEnabled()) {
        return { isWorkUsableBeforeTurn: false };
      }
      const isWorkUsableBeforeTurn = event.workId
        ? await new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (value: boolean) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(value);
            };
            const timer = setTimeout(() => finish(false), 150);
            timer.unref?.();
            void workUsableMilestones
              .isWorkUsable(event.workId!)
              .then((usable) => finish(Boolean(usable)))
              .catch(() => finish(false));
          })
        : false;
      const now = new Date();
      void Promise.resolve(
        db
          .insert(trackingTurnRuns)
          .values(asInsert(trackingTurnRuns, {
            turnId: event.turnId,
            chatId: event.chatId,
            workId: event.workId ?? null,
            workType: event.workType,
            studio: event.studio,
            turnIndex: event.turnIndex,
            accountId: actor.accountId,
            workspaceId: actor.externalWorkspaceId,
            workspaceType: actor.workspaceType,
            traceId: event.traceId,
            isWorkUsableBeforeTurn,
            pilotExternal: isExternalPilot(actor, event.isPilot),
            attachmentCount: event.attachmentCount,
            attachmentKinds: event.attachmentKinds.length > 0 ? [...event.attachmentKinds] : null,
            status: 'running',
            startedAt: now,
            heartbeatAt: now,
          }))
          .onConflictDoNothing({ target: trackingTurnRuns.turnId }),
      ).catch(() => {
        // Best-effort turn run ledger persistence; never block turn execution.
      });
      return { isWorkUsableBeforeTurn };
    },
    async onTurnFinished(actor, event) {
      const now = event.occurredAt ?? new Date();
      const safeDurationMs = Number.isFinite(event.durationMs) ? Math.max(0, Math.round(event.durationMs)) : 0;
      const startedAtFallback = new Date(now.getTime() - safeDurationMs);
      // Business facts stay in the ledger. Never forward them to the v2 emitter.
      const pilotExternal = isExternalPilot(actor, event.isPilot);
      const saved = pilotExternal ? event.savedDelivery : undefined;
      const declared = pilotExternal ? [...new Set(event.declaredKinds)].filter(
        kind => kind === 'image' || kind === 'video' || kind === 'audio' || kind === '3d',
      ) : [];
      const confirmed = declared.filter(kind => saved?.kinds.includes(kind) && saved.confirmedKinds?.includes(kind));
      const delivery = saved ? {
        deliveryKinds: [...saved.kinds],
        ...(confirmed.length ? { confirmedKinds: confirmed } : {}),
        ...(saved.kinds.length ? { deliveredAt: saved.savedAt } : {}),
      } : {};
      try {
        await db
          .insert(trackingTurnRuns)
          .values(asInsert(trackingTurnRuns, {
            turnId: event.turnId,
            chatId: event.chatId,
            workId: event.workId ?? null,
            workType: event.workType,
            studio: event.studio,
            turnIndex: event.turnIndex,
            accountId: actor.accountId,
            workspaceId: actor.externalWorkspaceId,
            workspaceType: actor.workspaceType,
            traceId: event.traceId ?? actor.traceId ?? event.turnId,
            isWorkUsableBeforeTurn: event.isWorkUsableBeforeTurn,
            attachmentCount: event.attachmentCount,
            attachmentKinds: event.attachmentKinds.length > 0 ? [...event.attachmentKinds] : null,
            status: 'settled',
            startedAt: startedAtFallback,
            pilotExternal,
            ...delivery,
            ...(declared.length ? { declaredKinds: declared } : {}),
            heartbeatAt: now,
            settledAt: now,
          }))
          .onConflictDoUpdate({
            target: trackingTurnRuns.turnId,
            set: asUpdate(trackingTurnRuns, {
              status: 'settled',
              // Freeze all facts on the first real settlement. Watchdog loss is provisional. A replay cannot
              // move a successful delivery past the 24h boundary or relabel it as a new job.
              ...(declared.length ? {
                declaredKinds: sql`CASE WHEN ${trackingTurnRuns.status} <> 'settled' THEN excluded.declared_kinds ELSE ${trackingTurnRuns.declaredKinds} END`,
              } : {}),
              ...(saved ? {
                confirmedKinds: sql`CASE WHEN ${trackingTurnRuns.status} <> 'settled' THEN excluded.confirmed_kinds ELSE ${trackingTurnRuns.confirmedKinds} END`,
                deliveryKinds: sql`CASE WHEN ${trackingTurnRuns.status} <> 'settled' THEN excluded.delivery_kinds ELSE ${trackingTurnRuns.deliveryKinds} END`,
                deliveredAt: sql`CASE WHEN ${trackingTurnRuns.status} <> 'settled' THEN excluded.delivered_at ELSE ${trackingTurnRuns.deliveredAt} END`,
              } : {}),
              heartbeatAt: now,
              settledAt: now,
              ...(event.workId ? { workId: event.workId } : {}),
              ...(event.isWorkUsableBeforeTurn ? { isWorkUsableBeforeTurn: true } : {}),
              workType: event.workType,
              studio: event.studio,
            }),
          });
      } catch {
        // Best-effort turn run ledger settlement; never block analytics emission.
      }
      cloudTracking.trackTurnFinished(
        {
          accountId: actor.accountId,
          workspaceId: actor.externalWorkspaceId,
          workspaceType: actor.workspaceType,
          email: actor.email ?? null,
          studio: event.studio,
          workType: event.workType,
          surface: 'cloud_web',
          traceId: event.traceId ?? actor.traceId ?? event.turnId,
          ...(actor.isSynthetic ? { isSynthetic: true } : {}),
        },
        {
          turn_id: event.turnId,
          chat_id: event.chatId,
          ...(event.workId ? { work_id: event.workId } : {}),
          turn_index: event.turnIndex,
          outcome: event.outcome,
          ...(event.failureStage ? { failure_stage: event.failureStage } : {}),
          ...(event.failureCode ? { failure_code: event.failureCode } : {}),
          ...(event.failureCategory ? { failure_category: event.failureCategory } : {}),
          is_work_modified: event.isWorkModified,
          is_usable_after_turn: event.isUsableAfterTurn,
          is_work_usable_before_turn: event.isWorkUsableBeforeTurn,
          duration_ms: event.durationMs,
          ...(event.firstOutputMs !== undefined ? { first_output_ms: event.firstOutputMs } : {}),
          tool_call_count: event.toolCallCount,
          tool_failure_count: event.toolFailureCount,
          ...(event.toolCallCount > 0 ? { tool_sequence: [...event.toolSequence] } : {}),
          attachment_count: event.attachmentCount,
          ...(event.attachmentCount > 0 ? { attachment_kinds: [...event.attachmentKinds] } : {}),
          ...(event.modelId ? { model_id: event.modelId } : {}),
          ...(event.inputTokens !== undefined ? { input_tokens: event.inputTokens } : {}),
          ...(event.cachedInputTokens !== undefined ? { cached_input_tokens: event.cachedInputTokens } : {}),
          ...(event.outputTokens !== undefined ? { output_tokens: event.outputTokens } : {}),
          ...(event.isContextCompacted !== undefined ? { is_context_compacted: event.isContextCompacted } : {}),
        },
        { occurredAt: now },
      );
      if (turnColdArchive.enabled) {
        await turnColdArchive
          .writeTurnRecord({
            turnId: event.turnId,
            chatId: event.chatId,
            workId: event.workId ?? null,
            workType: event.workType, ...(event.workSubCategory ? { workSubCategory: event.workSubCategory } : {}),
            studio: event.studio,
            turnIndex: event.turnIndex,
            occurredAt: now.toISOString(),
            accountId: actor.accountId,
            workspaceType: actor.workspaceType,
            outcome: event.outcome,
            failureStage: event.failureStage,
            failureCode: event.failureCode,
            failureCategory: event.failureCategory,
            isWorkModified: event.isWorkModified,
            isUsableAfterTurn: event.isUsableAfterTurn,
            isWorkUsableBeforeTurn: event.isWorkUsableBeforeTurn,
            toolSequence: [...event.toolSequence],
            ...(event.toolCalls ? { toolCalls: [...event.toolCalls] } : {}),
            attachmentKinds: [...event.attachmentKinds],
            userText: event.userText,
            assistantText: event.assistantText,
          })
          .catch(() => {});
      }
    },
    async onFeedbackSubmitted(actor, event) {
      const now = new Date();
      const noteText = event.note?.trim() || null;
      const persistedWorkspaceId = actor.externalWorkspaceId ?? null;
      const persisted = await db
        .insert(workFeedback)
        .values(asInsert(workFeedback, {
          feedbackId: event.feedbackId,
          latestSubmissionId: event.submissionId,
          feedbackScene: event.feedbackScene,
          action: event.action,
          rating: event.rating ?? null,
          score: event.score ?? null,
          reasonTags: event.reasonTags && event.reasonTags.length > 0 ? [...event.reasonTags] : null,
          hasNote: Boolean(noteText),
          note: noteText,
          workId: event.workId ?? null,
          workType: event.workType,
          chatId: event.chatId ?? null,
          turnId: event.turnId ?? null,
          exportId: event.exportId ?? null,
          accountId: actor.accountId,
          workspaceId: persistedWorkspaceId,
          createdAt: now,
          updatedAt: now,
        }))
        .onConflictDoUpdate({
          target: workFeedback.feedbackId,
          set: asUpdate(workFeedback, {
            latestSubmissionId: event.submissionId,
            action: event.action,
            rating: event.rating ?? null,
            score: event.score ?? null,
            reasonTags: event.reasonTags && event.reasonTags.length > 0 ? [...event.reasonTags] : null,
            hasNote: Boolean(noteText),
            note: noteText,
            updatedAt: now,
          }),
          setWhere: and(
            eq(workFeedback.accountId, actor.accountId),
            persistedWorkspaceId !== null
              ? eq(workFeedback.workspaceId, persistedWorkspaceId)
              : isNull(workFeedback.workspaceId),
            eq(workFeedback.feedbackScene, event.feedbackScene),
            event.workId ? eq(workFeedback.workId, event.workId) : isNull(workFeedback.workId),
            event.turnId ? eq(workFeedback.turnId, event.turnId) : isNull(workFeedback.turnId),
            event.exportId ? eq(workFeedback.exportId, event.exportId) : isNull(workFeedback.exportId),
          ),
        })
        .returning({ feedbackId: workFeedback.feedbackId });

      if (persisted.length === 0) {
        throw new CloudError('FORBIDDEN', 'Feedback item belongs to another account, workspace, or target object.', {
          status: 403,
          applied: false,
        });
      }

      cloudTracking.trackFeedbackSubmitted(
        {
          accountId: actor.accountId,
          workspaceId: actor.externalWorkspaceId,
          workspaceType: actor.workspaceType,
          email: actor.email ?? null,
          studio: event.studio,
          workType: event.workType,
          surface: 'cloud_web',
          traceId: actor.traceId ?? event.submissionId,
        },
        {
          submission_id: event.submissionId,
          feedback_id: event.feedbackId,
          feedback_scene: event.feedbackScene,
          action: event.action,
          ...(event.action === 'clear'
            ? { rating: 'none' as const }
            : {
                ...(event.rating ? { rating: event.rating } : {}),
                ...(event.score !== undefined ? { score: event.score } : {}),
                ...(event.reasonTags && event.reasonTags.length > 0 ? { reason_tags: [...event.reasonTags] } : {}),
              }),
          has_note: Boolean(noteText),
          ...(event.workId ? { work_id: event.workId } : {}),
          ...(event.chatId ? { chat_id: event.chatId } : {}),
          ...(event.turnId ? { turn_id: event.turnId } : {}),
          ...(event.exportId ? { export_id: event.exportId } : {}),
        },
      );
    },
    onGenerationFinished: (actor, event) =>
      forwardCloudBridgeGenerationFinished(cloudTracking, actor, event, logger),
    onExportFinished: (actor, event) => forwardCloudBridgeExportFinished(cloudTracking, actor, event),
  };

  const assetNames = new AssetNamesService({ db, files });
  const workRounds = new WorkRoundsService(db, { cloudTracking, workUsableMilestones });
  const archives = new ProjectArchiveService({ db, storage, workspace, files, publicOrigin: config.APP_PUBLIC_ORIGIN });
  const library = deps.library !== undefined ? deps.library : new ShelfLibraryFileStore({ db, client: gameShelf });
  const assets = new AssetLibraryService({
    db,
    storage,
    queues,
    eventBus,
    library,
    presignPutTtlSec: config.S3_PRESIGN_PUT_TTL_SEC,
    libraryQuota: createLibraryQuotaGuard({ db, gateway, config, logger }),
  });
  cloudLibraryIndexer = assets;
  cloudMotionCatalog = { catalog, socialCatalog, runtimeRoot };
  const stabilitySurface = config.APP_DEPLOYMENT_MODE === 'cloud' ? 'cloud' : 'desktop';
  const exportsService = new ExportService({
    db,
    storage,
    queues,
    eventBus,
    presignGetTtlSec: config.S3_PRESIGN_GET_TTL_SEC,
    cloudTracking,
    surface: stabilitySurface,
    libraryQuota: assets.libraryQuota,
  });
  cloudTrailerServices = {
    scopedRecording: config.TRAILER_RECORDING_MODE === 'scoped' ? deps.trailerRuntime?.scoped : undefined,
    storage,
    runtimeRoot,
    enqueueRecord: async payload => { await queues.enqueueRenderExport('game_trailer_record', payload); },
    recordJobState: runId => trailerRecordJobState(queues.renderExport, runId),
    createProject: (ctx, input) => workspace.createProject(ctx, input),
    startExport: (ctx, projectId, options) => exportsService.startExport(ctx, projectId, options),
    getExport: (ctx, jobId) => exportsService.getExport(ctx, jobId),
    authContext: owner => cloudTrailerAuthContext(owner, config.AUTH_MODE),
    subscribe: (channel, onEvent) => eventBus.subscribe(channel, event => onEvent(event)),
  };
  const importAssets = new CloudImportAssetsService({
    store: createPgImportAssetsStore(db, { storage, library }),
    storage,
    queues,
    eventBus,
    config,
    libraryQuota: assets.libraryQuota,
  });
  const balanceCircuitRedis = deps.balanceCircuitRedis;
  if (balanceCircuitRedis) {
    setMediaBalanceCircuitRedis(balanceCircuitRedis);
  }
  const mcpRecoveryRedis: McpRecoveryRedis | undefined =
    balanceCircuitRedis && typeof balanceCircuitRedis.eval === 'function'
      ? (balanceCircuitRedis as McpRecoveryRedis)
      : undefined;
  const mcpRecovery =
    deps.mcpRecovery ?? mcpRecoveryReporterFromConfig(config, { redis: mcpRecoveryRedis, logger });
  const presence = deps.presence ?? createPresenceService();
  const runtimeProductId = config.APP_PRODUCT;
  const isGame = runtimeProductId === 'opengame';
  const mediaJobs = createCloudMediaJobsPort({
    gameProduct: isGame,
    unifiedCloud: config.APP_DEPLOYMENT_MODE === 'cloud' && cloudDesignStudioEnabled(config, Boolean(db)),
    db,
    queues,
    eventBus,
    assets,
    gateway,
    cloudTracking,
    logger,
    consoleUrl: config.OPENDESIGN_CONSOLE_URL,
    queuedCapPerWorkspace: config.APP_MEDIA_QUEUED_CAP_PER_WORKSPACE,
    balanceCircuitRedis,
    mcpRecovery,
  });

  const previewTokenSecret = resolvePreviewTokenSecret(config);
  const defaultGameTemplatesRoot = path.join(runtimeRoot, 'templates', 'games');
  const prismTemplateDirOverride = runtimeEnv.get('prismTemplateDir')?.trim() || '';
  const effectiveGameTemplatesRoot = prismTemplateDirOverride || defaultGameTemplatesRoot;
  const prismEnvActive = Boolean(
    !prismTemplateDirOverride && runtimeEnv.raw('prismEnv')?.trim(),
  );
  if (deps.prismGameObjectStore) {
    setPrismGameObjectStore(deps.prismGameObjectStore);
  } else if (
    prismEnvActive &&
    config.objectStorageConfigured &&
    typeof storage?.getObjectBuffer === 'function' &&
    typeof storage?.putObject === 'function' &&
    typeof storage?.putBlobIfAbsent === 'function' &&
    typeof storage?.headObject === 'function'
  ) {
    setPrismGameObjectStore(createStoragePrismGameObjectStore(storage));
  }
  if (
    prismEnvActive &&
    isPrismGameObjectStoreEnabled() &&
    typeof queues?.enqueueMediaIngest === 'function'
  ) {
    // Automatically pre-unpack new Prism game publications into S3 CAS via low-priority BullMQ job
    // deduplicated by publicationId across all API replicas (zero external webhook / manual CLI needed).
    setPrismGamePublicationObserver(async ({ environment, publicationId, mainUrl }) => {
      try {
        await queues.enqueueMediaIngest('sync_prism_game_bundles', { environment, publicationId, mainUrl });
      } catch (error) {
        logger.warn('Failed to enqueue Prism game S3 pre-unpack job', { environment, publicationId, error });
      }
    });
  } else {
    setPrismGamePublicationObserver(undefined);
  }
  const resolveGameTemplateRoot = createGameTemplateRootResolver({
    fallbackRoot: defaultGameTemplatesRoot,
  });
  // Cloud workspace games and Design projects keep their files in Shelf when configured (OPEND-6092, OPEND-6489).
  const shelfForGames = deps.shelf !== undefined ? deps.shelf : (isCloudBridgeEnabled(config) ? gameShelf() : null);
  const appOriginUrl = new URL(config.APP_PUBLIC_ORIGIN);
  // With Shelf, game metadata is in PostgreSQL, where the cloud bridge keeps it (OPEND-6399).
  const cloudGameRecords = isCloudBridgeEnabled(config)
    ? deps.gameRecords ?? (shelfForGames ? createPgGameStores(db) : diskGameRecords(cloudDataRoot(config)))
    : null;
  const bundleFiles = isCloudBridgeEnabled(config)
    ? new GameBundleFiles(cloudDataRoot(config), shelfForGames, { assets, appOrigin: appOriginUrl.origin }) : null;
  const shelfGames = bundleFiles && cloudGameRecords
    ? new ShelfGameSource({ games: cloudGameRecords, shelf: shelfForGames, files: bundleFiles,
        getShelfBinding: async (owner, gameId) => (await loadCloudBridge(config, authStore)).getShelfBinding(owner, gameId),
      })
    : null;
  const shareOrigin = new URL(config.WEB_PUBLISH_PUBLIC_ORIGIN ?? config.APP_GAME_PREVIEW_ORIGIN ?? config.PREVIEW_PUBLIC_ORIGIN ?? config.APP_PUBLIC_ORIGIN);
  const gameRuntimeAnalytics = config.GAME_RUNTIME_TRACERT_SPM_A
    ? {
        spmA: Number(config.GAME_RUNTIME_TRACERT_SPM_A),
        upstreamEndpoint: config.GAME_RUNTIME_TRACERT_ENDPOINT ?? DEFAULT_GAME_RUNTIME_TRACERT_UPSTREAM,
        relayUrl: `${shareOrigin.origin}${GAME_RUNTIME_ANALYTICS_RELAY_PATH}`,
        environment: (config.GAME_RUNTIME_TRACERT_ENVIRONMENT ?? (config.NODE_ENV === 'production' ? 'prod' : 'test')) as 'prod' | 'test',
      }
    : undefined;
  const publication = bundleFiles && shelfGames ? new GameWebPublishService({
    projects: deps.gameProjectReadPort ?? shelfGames, files: bundleFiles, store: deps.gamePublicationStore ?? pgGamePublications(db),
    origin: shareOrigin.origin,
    shareShellBaseUrl: resolveGameShareShellBaseUrl(config),
    retire: fleetRetireWorkspace(),
    cloudTracking,
    ...(gameRuntimeAnalytics
      ? {
          analytics: {
            endpoint: gameRuntimeAnalytics.relayUrl,
            spmA: gameRuntimeAnalytics.spmA,
            environment: gameRuntimeAnalytics.environment,
          },
        }
      : {}),
  }) : undefined;
  const shareSnapshotStorage = new MotionShareStorage(config.APP_DATA_DIR && !config.objectStorageConfigured
    ? { dataDir: config.APP_DATA_DIR } : { storage });
  const motionPublication = new MotionWebPublishService({
    origin: shareOrigin.origin, store: pgGamePublications(db, 'motion'),
    source: createMotionSourceLoader({ db, files, assets, dataDir: config.APP_DATA_DIR, appOrigin: appOriginUrl.origin }),
    storage: shareSnapshotStorage,
    cloudTracking,
  });
  const externalOpenDesignClient = externalOpenDesignConfigured(config)
    ? new OpenDesignHttpClient({
        baseUrl: config.OPENDESIGN_INTERNAL_BASE_URL!,
        serviceToken: config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN!,
        authStore,
        getAmrIdentity: () => activeCloudBridgeAmrIdentity,
      })
    : undefined;
  const designPublication = new DesignWebPublishService({
    origin: shareOrigin.origin, store: pgGamePublications(db, 'design'),
    source: createDesignSourceLoader({
      db,
      shelf: shelfForGames,
      assets,
      dataDir: config.APP_DATA_DIR,
      appOrigin: appOriginUrl.origin,
      ...(externalOpenDesignClient ? { remoteDesignClient: externalOpenDesignClient } : {}),
    }),
    storage: shareSnapshotStorage,
    cloudTracking,
  });
  const requestRateLimiter = new WindowedRateLimiter({ rateLimiter: deps.rateLimiter });
  const publishApprovals = new PublishApprovals(deps.publishApprovalStore ?? new LocalPublishApprovalStore());
  const { enabled: htmlCommunityEnabled, service: htmlCommunityService, htmlAgent } = createHtmlCommunityRuntime({
    logger, redis: deps.seoRedis,
    db, storage, config, shareOrigin: shareOrigin.origin, appOrigin: appOriginUrl.origin,
    tickets: deps.chatTickets, authStore, gateway, publishApprovals, limiter: requestRateLimiter,
  });
  const wechatPublish = bundleFiles && shelfGames ? new WechatCloudPublishService({
    projects: deps.gameProjectReadPort ?? shelfGames, files: bundleFiles, store: new WechatPublishStore(db),
    runner: deps.wechatCiRunner, cipher: new WechatCredentialCipher(config), egressIp: config.WECHAT_EGRESS_IP,
    cloudTracking,
  }) : undefined;
  const cloudTools = cloudPhase1Tools(config.APP_PUBLIC_ORIGIN, Boolean(wechatPublish), isCloudBridgeEnabled(config), Boolean(htmlAgent));
  const mcpCapabilities = { ...cloudPhase1McpCapabilities, tools: cloudTools.map(tool => tool.name) };
  const scenarioStores = createPgScenarioStores(db, storage);
  cloudScenarioStores = scenarioStores;
  const designStudioEnabled = isCloudBridgeEnabled(config) && cloudDesignStudioEnabled(config, Boolean(db));
  const pilotTvPort =
    config.OPENTV_INTERNAL_BASE_URL && config.OPENTV_SUPERAGENT_SERVICE_TOKEN
      ? createHttpPilotTvPort({
          baseUrl: config.OPENTV_INTERNAL_BASE_URL,
          serviceToken: config.OPENTV_SUPERAGENT_SERVICE_TOKEN,
          fetchImpl: lens.createFetch({ spanNamePrefix: 'opentv-internal' }),
        })
      : undefined;

  const imageUpload = supportsHostedMediaMcp(config.APP_PRODUCT)
    ? createImageUpload({ db, storage, assets, origin: config.APP_PUBLIC_ORIGIN }) : undefined;
  const mcpDispatcher = new McpToolDispatcher(
    config,
    { ...createMcpDomainPorts({
      db, storage, queues,
      config,
      runtimeRoot,
      authStore,
      workspace,
      files,
      history,
      catalog,
      socialCatalog,
      assets,
      exports: exportsService,
      workRounds,
      assetNames,
      archives,
      importAssets,
      gateway,
      cloudTracking,
      workUsableMilestones,
      scenarioStores,
      designProjectsFor: designStudioEnabled
        ? async (owner) => (await loadCloudBridge(config, authStore, authCache, db)).designProjectsFor?.(owner) ?? null
        : undefined,
      mediaJobs,
    }), imageUpload: imageUpload?.call, gamePublication: publication, motionPublication, designPublication, htmlCommunity: htmlCommunityEnabled ? htmlCommunityService : undefined, htmlAgent, wechatPublish, publishApprovals, balanceCircuitRedis, mcpRecovery,
    ...(pilotTvPort ? { pilotTv: pilotTvPort } : {}),
    // The cloud Pilot Agent's game tools run in the bridge against the Shelf revision Pilot committed (OPEND-6188).
    ...(isCloudBridgeEnabled(config)
      ? {
          importGameProp: async (owner, gameId, catalogId, palette) =>
            (await loadCloudBridge(config, authStore)).importGameProp(owner, gameId, catalogId, palette),
          customizeGame: async (owner, args) => (await loadCloudBridge(config, authStore)).customizeGame(owner, args),
          pilotGames: {
            callGameTool: async (
              claims: PilotTurnClaims,
              call: CloudGameToolCall,
              trackingActor?: CloudTrackingBridgeActor,
            ) => (await loadCloudBridge(config, authStore)).callGameTool(claims, call, trackingActor),
            createGame: async (
              claims: PilotTurnClaims,
              call: CloudGameCreateCall,
              trackingActor?: CloudTrackingBridgeActor,
            ) => (await loadCloudBridge(config, authStore)).createGame(claims, call, trackingActor),
            createDesign: async (
              claims: PilotTurnClaims,
              call: CloudDesignCreateCall,
              trackingActor?: CloudTrackingBridgeActor,
            ) => (await loadCloudBridge(config, authStore)).createDesign(claims, call, trackingActor),
            listGames: async (claims: PilotTurnClaims, listOptions?: { limit?: number; cursor?: string }) =>
              (await loadCloudBridge(config, authStore)).listGames(claims, listOptions),
            listDesigns: async (claims: PilotTurnClaims, listOptions?: { limit?: number; cursor?: string }) =>
              (await loadCloudBridge(config, authStore)).listDesigns(claims, listOptions),
            getGameVersions: async (
              claims: PilotTurnClaims,
              call: Parameters<NonNullable<PilotGamesPort['getGameVersions']>>[1],
            ) => (await loadCloudBridge(config, authStore)).getGameVersions(claims, call),
            getDesign: async (claims: PilotTurnClaims, projectId: string, options?: { syncAgentChange?: boolean }) =>
              (await loadCloudBridge(config, authStore)).getDesign(claims, projectId, options),
            applyDesignSystem: async (
              claims: PilotTurnClaims,
              call: Parameters<NonNullable<PilotGamesPort['applyDesignSystem']>>[1],
            ) => (await loadCloudBridge(config, authStore)).applyDesignSystem(claims, call),
            indexGameAssets: async (
              claims: PilotTurnClaims,
              call: Parameters<NonNullable<PilotGamesPort['indexGameAssets']>>[1],
            ) => (await loadCloudBridge(config, authStore)).indexGameAssets(claims, call),
            readChatUploadBytes: async (
              claims: PilotTurnClaims,
              input: { uploadId: string; maxBytes?: number },
            ) => (await loadCloudBridge(config, authStore)).readChatUploadBytes(claims, input),
          },
        }
      : {}) },
    { cloudTracking, logger, authCache },
  );

  const templateGames = new BuiltinTemplateGameSource({
    templatesRoot: effectiveGameTemplatesRoot,
    resolveTemplatesRoot: resolveGameTemplateRoot,
    usePrismBundleIndex: !prismEnvActive,
  });
  if (config.APP_PRODUCT === 'opengame' && prismEnvActive) {
    // Start the same release sync used by guest and workspace galleries before the first visit.
    void templateGames.catalog().catch(error => logger.warn('Game catalog warmup failed', { error }));
  }
  const gameContentSources: readonly GamePlayContentSource[] = deps.gameContentSources ?? [
    templateGames,
    ...(shelfGames ? [shelfGames] : []),
    ...(publication ? [publication] : []),
  ];
  const gameInteractions = new GameInteractionService({
    store: deps.gameInteractionStore ?? new PgGameInteractionStore(db),
  });
  const gamePlay = new GamePlayService({
    sources: gameContentSources,
    tokenSecret: previewTokenSecret,
    tokenTtlSec: config.PREVIEW_TOKEN_TTL_SEC,
    ...gamePlayOrigins(config),
    projects: deps.gameProjectReadPort ?? shelfGames ?? undefined,
    draftPolicy: shelfGames && gameContentSources.includes(shelfGames) ? 'resource-visibility' : undefined,
    shares: deps.gameShareSnapshotPort ?? publication,
  });
  const gameSearchTemplates: GameTemplateCatalogPort =
    deps.gameSearchTemplateCatalog ??
    new CatalogGameTemplateSearchPort({
      loadCatalog: () => templateGames.catalog(),
      includeCommunity: true,
    });
  const gameSearchProjects: GameProjectReadPort | undefined =
    deps.gameProjectReadPort ??
    (cloudGameRecords
      ? new CloudUserGameProjectReadPort({
          games: cloudGameRecords,
          ...(isCloudBridgeEnabled(config)
            ? {
                getShelfBinding: async (owner, gameId) =>
                  (await loadCloudBridge(config, authStore)).getShelfBinding(owner, gameId),
              }
            : {}),
        })
      : undefined);
  const gameSearch = new GameSearchService({
    templates: gameSearchTemplates,
    projects: gameSearchProjects,
    draftPolicy: 'resource-visibility',
  });

  const externalDesignHandler = externalOpenDesignClient
    ? createExternalDesignTool({
        client: externalOpenDesignClient, assets,
        publication: designPublication,
        appOrigin: appOriginUrl.origin,
      })
    : undefined;
  const externalGameTool = deps.externalGameTool ?? ((shelfForGames && gameSearchProjects && publication) || externalDesignHandler || pilotTvPort ? createExternalGameTool({
    ...(shelfForGames && gameSearchProjects && publication ? {
      projects: gameSearchProjects,
      shelf: shelfForGames,
      publication,
      createOwnedGame: async (owner, title, requestId, trackingActor) =>
        (await loadCloudBridge(config, authStore)).createOwnedGame(owner, title, requestId, trackingActor),
      refreshGameDelivery: async (owner, gameId, trackingActor) =>
        (await loadCloudBridge(config, authStore)).refreshGameDelivery(owner, gameId, trackingActor),
    } : {}),
    ...(externalDesignHandler ? { design: externalDesignHandler } : {}),
    ...(pilotTvPort ? { tv: pilotTvPort } : {}),
    appOrigin: appOriginUrl.origin,
  }) : undefined);

  const amrIdentity =
    deps.amrIdentity ??
    (config.AUTH_MODE === 'oidc'
      ? amrIdentityClientFromAppConfig(config, authCache, logger, createIdentityFetch(lens))
      : undefined);

  const bridgeAmrPilotAuth = amrPilotAuthFromConfig(
    config,
    lens.createFetch({ spanNamePrefix: 'amr-pilot-auth' }),
  );
  activeCloudBridgeAmrIdentity = amrIdentity;
  activeCloudBridgeAmrPilotAuth = bridgeAmrPilotAuth;

  const channelsOdi = createChannelsAndOdiWiring({
    deps, config, internalServiceToken, amrIdentity, db, eventBus, defaultFetch: lens.createFetch({ spanNamePrefix: 'channels-odi' }),
    cloudBridgeEnabled: isCloudBridgeEnabled(config), loadBridge: () => loadCloudBridge(config, authStore, authCache, db),
    authStore, assets, publishApprovals, appOrigin: appOriginUrl.origin, publication, designPublication, motionPublication,
    isShuttingDown: deps.isShuttingDown,
    cloudTracking,
    resolveTrackingActor: (owner) => resolveCloudTrackingActorForOwner(authStore, { workspaceId: owner.workspaceId, userId: owner.ownerId }),
    isSynthetic: (c) => isSyntheticTraffic({
      url: c.req.url,
      headers: c.req.raw.headers,
      remoteAddress: (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress,
      authToken: config.SYNTHETIC_PROBE_TOKEN,
      allowUntrustedMarkers: !isProductionCloudConfig(config),
    }),
    logger,
  });

  const services: ApiAppServices = {
    createReviewerPreviewUrl: htmlCommunityService.reviewerPreview ? htmlCommunityService.createReviewerPreviewUrl : undefined,
    authStore, gateway, catalog, welcomeBootstrap, files, history, workspace, assetNames,
    workRounds, archives, assets, exports: exportsService, importAssets, mediaJobs,
    mcpDispatcher, gameInteractions, gamePlay, gameSearch, ...channelsOdi.services,
  };

  bindCloudBridgeMediaObserver({ enabled: config.MODEL_GATEWAY_MODE === 'opendesign' && config.AUTH_MODE === 'oidc', authStore, amrIdentity, gateway });

  const authDeps: AuthMiddlewareDeps = {
    config,
    store: authStore,
    cache: authCache,
    oidc,
    oauth21,
    amrIdentity,
    requireBearerOnDevMcp: deps.requireBearerOnDevMcp,
    // Pilot turn tokens need the cloud bridge to confirm the turn is running; without it they are rejected.
    ...(isCloudBridgeEnabled(config)
      ? {
          isPilotTurnActive: async (claims: PilotTurnClaims) => (await loadCloudBridge(config, authStore)).isPilotTurnActive(claims),
          stopPilotTurn: async (claims: PilotTurnClaims, reason: string) => (await loadCloudBridge(config, authStore)).stopPilotTurn(claims, reason),
        }
      : {}),
  };
  const rawAuthMiddleware = createAuthMiddleware(authDeps);
  const authMiddleware = async (c: Context<AuthEnv>, next: () => Promise<void>) =>
    rawAuthMiddleware(c, async () => {
      const auth = c.get('auth');
      if (auth) {
        lens.identify(auth.userId);
        lens.setContext({ workspaceId: auth.workspaceId });
      }
      await next();
    });

  // Bounded per-process cache of workspaces confirmed welcome-bootstrapped in PG.
  const bootstrappedWorkspaces = new Set<string>();
  const ensureWelcomeOnce = async (auth: AuthContext): Promise<void> => {
    if (deps.disableWelcomeBootstrap) return;
    if (bootstrappedWorkspaces.has(auth.workspaceId)) return;
    try {
      await welcomeBootstrap.ensureWelcomeProject(auth);
      if (bootstrappedWorkspaces.size >= WELCOME_CACHE_LIMIT) {
        bootstrappedWorkspaces.clear();
      }
      bootstrappedWorkspaces.add(auth.workspaceId);
    } catch (error) {
      if (
        isCloudError(error) &&
        (error.code === 'NOT_FOUND' ||
          error.code === 'TEMPLATE_NOT_COPYABLE' ||
          error.code === 'TEMPLATE_MEDIA_UNAVAILABLE')
      ) {
        logger.warn('Welcome template not yet synced in catalog; skipping first-access bootstrap', {
          workspaceId: auth.workspaceId,
          code: error.code,
        });
        return;
      }
      logger.warn('First-access welcome bootstrap failed (non-fatal)', {
        workspaceId: auth.workspaceId,
        error,
      });
    }
  };

  const previewOriginUrl = config.PREVIEW_PUBLIC_ORIGIN ? new URL(config.PREVIEW_PUBLIC_ORIGIN) : null;
  const previewHostIsolationEnabled = Boolean(isolatedPreviewOrigin(config));
  /** Who a design preview request on the preview origin reads for, from its verified token. */
  const designPreviewOwners = new WeakMap<Request, CloudDataOwner>();
  const parsedExtraFrameOrigins = parseStudioCspExtraFrameOrigins(config.STUDIO_CSP_EXTRA_FRAME_ORIGINS);
  if (parsedExtraFrameOrigins.rejected.length > 0) {
    logger.warn('Ignoring invalid STUDIO_CSP_EXTRA_FRAME_ORIGINS entries; only exact https:// origins are allowed', {
      rejected: parsedExtraFrameOrigins.rejected,
    });
  }
  const documentPolicy = studioDocumentPolicies(config, {
    appOrigin: appOriginUrl.origin,
    previewOrigin: previewHostIsolationEnabled && previewOriginUrl ? previewOriginUrl.origin : null,
    storagePublicOrigin: normalizeCspOrigin(config.S3_PUBLIC_ENDPOINT ?? config.S3_ENDPOINT),
    scriptHashes: studioScriptHashes(runtimeRoot),
    extraFrameOrigins: parsedExtraFrameOrigins.origins,
    amrSessionSyncOrigin: amrSessionSyncFrameOrigin(config),
    clarityEnabled: Boolean(cloudTracking.browserConfig().clarityProjectId),
  });
  const corsAllowedOrigins = resolveApiCorsAllowedOrigins(config);
  const corsAllowedOriginSet = new Set(corsAllowedOrigins);
  const previewHostRequests = new WeakSet<Request>();

  const authWithWelcome = async (c: Context<AuthEnv>, next: () => Promise<void>) => {
    if (previewHostRequests.has(c.req.raw)) {
      await next();
      return;
    }
    let ranNext = false;
    const response = await authMiddleware(c, async () => {
      const auth = c.get('auth');
      if (auth) {
        await ensureWelcomeOnce(auth);
      }
      ranNext = true;
      await next();
    });
    if (!ranNext && response) return response;
  };

  const fontsAuthMiddleware = async (c: Context<AuthEnv>, next: () => Promise<void>) => {
    if (previewHostRequests.has(c.req.raw)) {
      await next();
      return;
    }
    return authMiddleware(c, next);
  };

  const app = new Hono<AuthEnv & CspReportEnv>().use('/auth/*', preventAuthStorage);
  installMergedSite(app, config);
  installGameBoundary(app, {
    config: config.gameTestVerifier, redis: deps.gameReplayStore, store: authStore, amr: amrIdentity,
    bridge: isCloudBridgeEnabled(config) ? () => loadCloudBridge(config, authStore, authCache) : undefined,
  });

  // Mount Lens correlation + OTLP SERVER span middleware first so every downstream log,
  // error, BullMQ enqueue, and internal HTTP call shares trace_id / span_id / session_id / request_id.
  app.use('*', lens.honoMiddleware());
  app.use('/mcp', gameRequestContext);
  app.use(phaseOneCallPath, gameRequestContext);

  app.onError((error, c) => {
    const auth = c.get('auth') as AuthContext | undefined;
    if (auth) {
      lens.identify(auth.userId);
      lens.setContext({ workspaceId: auth.workspaceId });
    }
    const response = apiErrorResponse(error, c);
    if (response) return response;
    lens.captureError(error, {
      feature: 'api',
      area: c.req.path,
      tags: { method: c.req.method },
    });
    const path = c.req.path;
    const isMcpTraffic = path === '/mcp' || path.startsWith('/mcp/') || auth?.entry === 'mcp';
    const route = normalizeHttpRouteLabel(routePath(c), path, 500);
    const callerSource = isMcpTraffic && auth ? resolveMcpCallerSource(auth) : undefined;
    logger.error('Unhandled API error', {
      error,
      product: normalizeProductLabel(config.APP_PRODUCT),
      method: c.req.method,
      path,
      route,
      ...(callerSource ? { caller_source: callerSource } : {}),
      ...(auth ? { userId: auth.userId, workspaceId: auth.workspaceId, authMethod: auth.authMethod } : {}),
      ...(auth?.clientId ? { clientId: auth.clientId } : {}),
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });

  const resolveResponseStatus = (c: Context<AuthEnv>): number => {
    const outgoing = (c.env as Partial<HttpBindings> | undefined)?.outgoing;
    if (c.res === RESPONSE_ALREADY_SENT && outgoing && typeof outgoing.statusCode === 'number' && outgoing.statusCode > 0) {
      return outgoing.statusCode;
    }
    return c.res?.status ?? 500;
  };

  const isTrustedSynthetic = (c: Context<AuthEnv>): boolean =>
    isSyntheticTraffic({
      url: c.req.url,
      headers: c.req.raw.headers,
      remoteAddress: (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress,
      authToken: config.SYNTHETIC_PROBE_TOKEN,
      allowUntrustedMarkers: !isProductionCloudConfig(config),
    });

  app.use('*', async (c, next) => {
    const endInFlight = beginHttpInFlight();
    const startNs = process.hrtime.bigint();
    const synthetic = isTrustedSynthetic(c);
    c.set('isSynthetic', synthetic);
    try {
      await next();
    } finally {
      endInFlight();
      if (!synthetic) {
        const status = resolveResponseStatus(c);
        recordHttpRequest({
          method: c.req.method,
          route: normalizeHttpRouteLabel(routePath(c), c.req.path, status),
          status,
          durationSeconds: elapsedSecondsSince(startNs),
        });
      }
    }
  });

  // Structured audit/access log for API, Auth, OAuth & MCP traffic (spec §验收 2).
  app.use('*', async (c, next) => {
    const path = c.req.path;
    const isAuditedRoute =
      path.startsWith('/motion-api/') ||
      path.startsWith('/cloud-api/') ||
      path.startsWith('/api/') ||
      path === '/mcp' || path.startsWith('/mcp/') ||
      path.startsWith('/auth/') ||
      path.startsWith('/oauth/');
    if (!isAuditedRoute || path.startsWith('/api/health')) {
      await next();
      return;
    }
    const startedAt = Date.now();
    const synthetic = isTrustedSynthetic(c);
    await next();
    if (c.get('expectedCspReportOnly') && c.res.status < 500) return;
    const auth = c.get('auth') as AuthContext | undefined;
    if (auth) {
      lens.identify(auth.userId);
      lens.setContext({ workspaceId: auth.workspaceId });
    }
    const status = resolveResponseStatus(c);
    const durationMs = Date.now() - startedAt;
    const route = normalizeHttpRouteLabel(routePath(c), c.req.path, status);
    const isMcpTraffic = path === '/mcp' || path.startsWith('/mcp/') || auth?.entry === 'mcp';
    const rawMcpSessionId = isMcpTraffic ? c.req.header('mcp-session-id')?.trim() : undefined;
    const safeSessionId = rawMcpSessionId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawMcpSessionId) ? rawMcpSessionId : undefined;
    logger.info('HTTP request completed', {
      product: normalizeProductLabel(config.APP_PRODUCT),
      method: c.req.method,
      ...(path === imageUploadPath ? { route: 'mcp_image_upload' } : { path: routePath(c), route }),
      status, durationMs, duration_ms: durationMs,
      ...(synthetic ? { is_synthetic: true } : {}),
      ...(isMcpTraffic && auth ? { caller_source: resolveMcpCallerSource(auth) } : {}),
      ...(safeSessionId ? { session_id: safeSessionId } : {}),
      ...(auth
        ? {
            userId: auth.userId,
            workspaceId: auth.workspaceId,
            authMethod: auth.authMethod,
            ...(auth.entry ? { entry: auth.entry } : {}),
            ...(auth.clientId ? { clientId: auth.clientId } : {}),
          }
        : {}),
    });
  });

  // -------------------------------------------------------------------------
  // Handle public games before session resolution, including when development shares the app host.
  app.use('*', async (c, next) => {
    const incoming = normalizeHostForOrigin(resolveIncomingRequestHost(c.req.raw, config.TRUST_PROXY_HOPS), shareOrigin);
    const shareHost = incoming === shareOrigin.host.toLowerCase();
    if (c.req.path.startsWith('/share/motion/')) {
      if (!shareHost) return c.notFound();
    } else if (c.req.path.startsWith('/share/design/')) {
      if (!shareHost) return c.notFound();
    } else if (c.req.path.startsWith('/share/html/')) {
      if (!shareHost || !htmlCommunityEnabled) return c.notFound();
    } else if (c.req.path.startsWith('/share/game/')) {
      if (!shareHost || !publication) return c.notFound();
    } else if (c.req.path === GAME_RUNTIME_ANALYTICS_RELAY_PATH) {
      if (!shareHost || !gameRuntimeAnalytics) return c.notFound();
    } else if (shareHost && shareOrigin.host !== appOriginUrl.host && shareOrigin.host !== previewOriginUrl?.host) {
      return c.notFound();
    }
    return next();
  });
  if (gameRuntimeAnalytics) {
    app.route(
      GAME_RUNTIME_ANALYTICS_RELAY_PATH,
      tracertRelayRoutes({
        spmA: gameRuntimeAnalytics.spmA,
        upstreamEndpoint: gameRuntimeAnalytics.upstreamEndpoint,
        fetchFn: deps.gameRuntimeTracertFetch,
      }),
    );
  }
  // Tracking ingestion, public share beacons, and guest game plays share one limiter and one
  // client-IP resolver so proxy hops, socket fallbacks and bucket eviction never drift across surfaces.
  const sharePreviewTrackingOptions = {
    cloudTracking,
    rateLimiter: requestRateLimiter,
    trustProxyHops: config.TRUST_PROXY_HOPS,
    extraFrameAncestors: mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN),
  };
  app.route('/share/motion', publicPreviewRoutes('motion', motionPublication, appOriginUrl.origin, sharePreviewTrackingOptions));
  app.route('/share/design', publicPreviewRoutes('design', designPublication, appOriginUrl.origin, sharePreviewTrackingOptions));
  if (htmlCommunityEnabled) mountHtmlCommunityShareRoutes(app, { service: htmlCommunityService, shareOrigin: shareOrigin.origin, appOrigin: appOriginUrl.origin });
  if (publication) {
    app.route('/share/game', publicPreviewRoutes('game', publication, appOriginUrl.origin, { ...sharePreviewTrackingOptions, analyticsEndpoint: gameRuntimeAnalytics?.relayUrl }));
  }

  if (htmlCommunityService.isolatedPreview && previewHostIsolationEnabled) {
    app.route(reviewPath, reviewerPreviewRoutes(htmlCommunityService, config.TRUST_PROXY_HOPS));
  }

  // 0. Cookie-less Preview Subdomain Isolation Middleware (c5)
  //    Active whenever PREVIEW_PUBLIC_ORIGIN is configured on a distinct host.
  //    Never reads or sets session cookies; blocks all API/Auth/MCP/mutating routes.
  // -------------------------------------------------------------------------
  app.use('*', async (c, next) => {
    if (!previewHostIsolationEnabled || !previewOriginUrl) {
      await next();
      return;
    }

    const incomingHost = resolveIncomingRequestHost(c.req.raw, config.TRUST_PROXY_HOPS);
    if (normalizeHostForOrigin(incomingHost, previewOriginUrl) !== previewOriginUrl.host.toLowerCase()) {
      await next();
      return;
    }

    const requestOrigin = c.req.header('origin')?.trim() || null;
    const method = c.req.method.toUpperCase();
    const pathname = new URL(c.req.url).pathname;

    const rejectIsolated = (message: string) =>
      applyIsolatedPreviewHeaders(
        c.json({ code: 'PREVIEW_ORIGIN_ISOLATED', error: message, applied: false }, 403),
        appOriginUrl.origin,
        corsAllowedOriginSet,
        requestOrigin,
      );

    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      return rejectIsolated(`Method ${method} is blocked on the isolated preview origin.`);
    }

    if (pathname === DESIGN_RUNNER_PATH && method !== 'OPTIONS') {
      const studios = [appOriginUrl.origin, ...mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN)];
      return applyIsolatedPreviewHeaders(
        designPreviewRunner(studios, method === 'HEAD'),
        appOriginUrl.origin, corsAllowedOriginSet, requestOrigin,
      );
    }

    if (htmlCommunityEnabled && pathname === HTML_PASTE_PREVIEW_PATH && method !== 'OPTIONS') {
      const studios = [appOriginUrl.origin, ...mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN)];
      return applyIsolatedPreviewHeaders(
        htmlPastePreview(previewOriginUrl.origin, studios, method === 'HEAD'),
        appOriginUrl.origin, corsAllowedOriginSet, requestOrigin,
      );
    }

    if (pathname === '/api/motion-guide-preview.html' && method !== 'OPTIONS') {
      return applyIsolatedPreviewHeaders(
        motionGuidePreview(appOriginUrl.origin, c.req.query('file'), method === 'HEAD'),
        appOriginUrl.origin, corsAllowedOriginSet, requestOrigin,
      );
    }

    const isPublicPreviewAsset =
      pathname === '/api/health/live' ||
      pathname === '/api/runtime.js' ||
      pathname === PREVIEW_BRIDGE_PATH || PREVIEW_BRIDGE_ASSET_RE.test(pathname) ||
      pathname === '/api/vendor/snapdom.js' ||
      pathname === BROWSER_EXPORT_VENDOR_PATH ||
      pathname.startsWith('/api/vendor/gsap/');
    const isReadOnlyFontAsset = pathname === '/api/fonts' || pathname.startsWith('/api/fonts/');
    const projectPreviewMatch = PREVIEW_PROJECT_PATH_RE.exec(pathname);
    const gamePlayPreviewMatch = PREVIEW_GAME_PLAY_PATH_RE.exec(pathname);
    const designPreviewMatch = designStudioEnabled ? DESIGN_PREVIEW_PATH_RE.exec(pathname) : null;

    if (!isPublicPreviewAsset && !isReadOnlyFontAsset && !projectPreviewMatch && !gamePlayPreviewMatch && !designPreviewMatch) {
      return rejectIsolated(`Route ${pathname} is blocked on the isolated preview origin.`);
    }

    if (method === 'OPTIONS') {
      return applyIsolatedPreviewHeaders(
        new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'X-OpenMotion-Preview-Token, X-OpenGame-Preview-Token, Range, If-None-Match',
            'Access-Control-Max-Age': '600',
          },
        }),
        appOriginUrl.origin,
        corsAllowedOriginSet,
        requestOrigin,
      );
    }

    if (designPreviewMatch) {
      let projectId = '';
      let token = '';
      try {
        projectId = decodeURIComponent(designPreviewMatch[1]);
        token = decodeURIComponent(designPreviewMatch[2]);
      } catch {
        // A malformed segment carries no valid token.
      }
      const claims = verifyDesignPreviewToken(token, previewTokenSecret, projectId);
      if (!claims) {
        const reqUrl = new URL(c.req.url);
        if (reqUrl.searchParams.get('thumb') === '1' && (method === 'GET' || method === 'HEAD')) {
          // Sandboxed thumbnail iframes cannot read HTTP 401 JSON without rendering it visibly; return a
          // transparent HTML sentinel that asks the parent frame to re-sign its preview token instead.
          const thumbExpiredHtml = '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden}</style></head><body><script>try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:"om:thumb-auth-expired"},"*");}}catch(e){}</script></body></html>';
          return applyIsolatedPreviewHeaders(
            new Response(method === 'HEAD' ? null : thumbExpiredHtml, {
              status: 401,
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
              },
            }),
            appOriginUrl.origin,
            corsAllowedOriginSet,
            requestOrigin,
          );
        }
        return applyIsolatedPreviewHeaders(
          c.json({ code: 'UNAUTHORIZED', error: 'A valid design preview token is required on the isolated preview origin.', applied: false }, 401),
          appOriginUrl.origin,
          corsAllowedOriginSet,
          requestOrigin,
        );
      }
      designPreviewOwners.set(c.req.raw, { workspaceId: claims.wid, userId: claims.uid });
      previewHostRequests.add(c.req.raw);
    } else if (gamePlayPreviewMatch) {
      let gameId: string;
      try {
        gameId = decodeURIComponent(gamePlayPreviewMatch[1]);
      } catch {
        return applyIsolatedPreviewHeaders(
          c.json({ code: 'INVALID_PATH', error: 'Malformed gameId in preview path.', applied: false }, 400),
          appOriginUrl.origin,
          corsAllowedOriginSet,
          requestOrigin,
        );
      }
      const canonicalPublicPublicationMatch =
        /^\/(?:motion-api|cloud-api|api)\/games\/[^/]+\/play\/\.publication\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})(?:\/|$)/.exec(
          pathname,
        );
      const gameToken = extractGamePreviewToken(c.req.raw);
      if (gameToken) {
        const verifiedGameToken = gamePlay.verifyPreviewToken(gameToken, gameId);
        if (!verifiedGameToken) {
          return applyIsolatedPreviewHeaders(
            c.json(
              {
                code: 'UNAUTHORIZED',
                error: 'Valid game preview token is required on the isolated preview origin.',
                applied: false,
              },
              401,
            ),
            appOriginUrl.origin,
            corsAllowedOriginSet,
            requestOrigin,
          );
        }
      } else if (!canonicalPublicPublicationMatch) {
        return applyIsolatedPreviewHeaders(
          c.json(
            {
              code: 'UNAUTHORIZED',
              error: 'Valid game preview token is required on the isolated preview origin.',
              applied: false,
            },
            401,
          ),
          appOriginUrl.origin,
          corsAllowedOriginSet,
          requestOrigin,
        );
      }
      previewHostRequests.add(c.req.raw);
    } else if (projectPreviewMatch) {
      let projectId: string;
      try {
        projectId = decodeURIComponent(projectPreviewMatch[1]);
      } catch {
        return applyIsolatedPreviewHeaders(
          c.json({ code: 'INVALID_PATH', error: 'Malformed projectId in preview path.', applied: false }, 400),
          appOriginUrl.origin,
          corsAllowedOriginSet,
          requestOrigin,
        );
      }

      const pathCredential = /^\/api\/projects\/[^/]+\/preview\/~assets\/([^/]+)\//.exec(pathname)?.[1];
      const credential = pathCredential ?? extractPreviewToken(c.req.raw);
      const signed = verifyPreviewToken(credential, previewTokenSecret, { expectedProjectId: projectId });
      const workspaceId = isAssetLease(pathCredential)
        ? await resolveAssetWorkspace(authCache, projectId, pathCredential)
        : signed?.wid;
      const parent = signed?.studioOrigin ? configuredMergedSiteBase(config, signed.studioOrigin) : null;
      if (!workspaceId || !credential || (signed?.studioOrigin && !parent)) {
        return applyIsolatedPreviewHeaders(
          c.json(
            {
              code: 'UNAUTHORIZED',
              error: 'Valid project-scoped preview token is required on the isolated preview origin.',
              applied: false,
            },
            401,
          ),
          appOriginUrl.origin,
          corsAllowedOriginSet,
          requestOrigin,
        );
      }

      if (parent) c.set('previewStudioOrigin', parent.origin);
      c.set('previewAssetBase', previewAssetBase(previewOriginUrl.origin, projectId, signed?.assetLease ?? credential));
      c.set('auth', buildPreviewAuthContext({ wid: workspaceId, pid: projectId }, config.AUTH_MODE));
      previewHostRequests.add(c.req.raw);
    } else if (isReadOnlyFontAsset) {
      // Baked container fonts & Google Font CSS proxy carry no tenant secrets; never read session cookies.
      c.set('auth', {
        workspaceId: PREVIEW_FONT_VIEWER_ID,
        userId: PREVIEW_FONT_VIEWER_ID,
        role: 'viewer',
        scopes: ['projects:read'],
        authMode: config.AUTH_MODE,
        authMethod: 'preview_token',
        displayName: 'Preview Font Reader',
      });
      previewHostRequests.add(c.req.raw);
    }

    await next();
    c.res = applyIsolatedPreviewHeaders(c.res, appOriginUrl.origin, corsAllowedOriginSet, requestOrigin);
  });

  app.route(STUDIO_CSP_REPORT_PATH, cspReportRoutes({
    logger, limiter: requestRateLimiter, trustProxyHops: config.TRUST_PROXY_HOPS, appOrigin: appOriginUrl.origin,
  }));

  // Setting a header on a finalized Hono response clones the bridge sentinel and triggers a second writeHead.
  app.use('*', async (c, next) => {
    await next();
    if (deps.isShuttingDown?.() && c.res !== RESPONSE_ALREADY_SENT) {
      c.header('Connection', 'close');
    }
  });

  // -------------------------------------------------------------------------
  // 1. Unauthenticated Health Probes (`/api/health/live`, `/api/health/ready`, `/api/health`)
  // -------------------------------------------------------------------------

  const declareShell = config.APP_STUDIO_SHELL_DECLARATION && isGame ? installStudioShell(app) : undefined;
  const motionLane = isGame && ((config.APP_MOTION_LANE_ENABLED ?? config.APP_GAME_SHELL_ENABLED) ||
    appOriginUrl.hostname.split('.')[0] === `${runtimeProductId}-ogsd`);
  const externalMcpCapabilities = isGame
    ? { protocol: 1, tools: [...hostedOpenGameTools, ...(htmlAgent ? [htmlPublishTool] : [])].map(tool => tool.name) }
    : mcpCapabilities;

  const checkReadiness = async () => {
    if (deps.isShuttingDown?.()) {
      return {
        ok: false,
        status: 'not_ready' as const,
        shuttingDown: true,
        version: VERSION,
        checks: { postgres: false, redis: false, storage: false },
        errors: ['server: shutting down'],
      };
    }
    const errors: string[] = [];
    const checkPg = async (): Promise<boolean> => {
      try {
        if (deps.checkDbHealth) return await deps.checkDbHealth();
        await db.execute(sql`SELECT 1`);
        return true;
      } catch (error) {
        errors.push(`postgres: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    };
    const checkRedis = async (): Promise<boolean> => {
      try {
        if (deps.checkRedisHealth) return await deps.checkRedisHealth();
        if (eventBus.checkHealth) return await eventBus.checkHealth();
        return true;
      } catch (error) {
        errors.push(`redis: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    };
    const checkS3 = async (): Promise<boolean> => {
      try {
        if (deps.checkStorageHealth) return await deps.checkStorageHealth();
        if (storage instanceof StorageService) {
          await observeDependencyOp('s3', 'head_bucket', () =>
            storage.internalClient.send(new HeadBucketCommand({ Bucket: storage.bucket })),
          );
          return true;
        }
        await storage.headObject('catalog/blobs/' + '0'.repeat(64));
        return true;
      } catch (error) {
        errors.push(`storage: ${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    };

    const [postgres, redis, s3] = await Promise.all([checkPg(), checkRedis(), checkS3()]);
    const catalogReady = isCatalogReady?.() ?? true;
    if (!catalogReady) errors.push('prism: waiting for initial catalog');
    const ok = postgres && redis && s3 && catalogReady;
    return {
      ok,
      status: ok ? 'ready' : 'not_ready',
      version: VERSION,
      checks: { postgres, redis, storage: s3 },
      channels: channelsOdi.getReadiness(redis),
      ...(errors.length > 0 ? { errors } : {}),
    };
  };

  app.get('/metrics', async (c) => {
    const bindings = c.env as Partial<HttpBindings> | undefined;
    const remoteAddress = bindings?.incoming?.socket?.remoteAddress;
    if (
      !isMetricsScrapeAuthorized({
        headers: c.req.raw.headers,
        requestUrl: c.req.url,
        remoteAddress,
        authToken: config.METRICS_AUTH_TOKEN,
      })
    ) {
      return c.json(
        {
          code: 'FORBIDDEN',
          error: 'Metrics endpoint is restricted to internal network scraping or configured bearer auth.',
        },
        403,
      );
    }
    return new Response(await renderPrometheusMetrics(), {
      status: 200,
      headers: {
        'Content-Type': METRICS_CONTENT_TYPE,
        'Cache-Control': 'no-store',
      },
    });
  });

  const cloudGeneration = buildCompletedCutoverStatus(config.APP_PUBLIC_ORIGIN).generation;
  app.get('/api/version', (c) => {
    c.header('Cache-Control', 'no-store');
    c.header(CUTOVER_GENERATION_HEADER, cloudGeneration);
    return c.json(
      {
        ok: true,
        service: 'api',
        appVersion: VERSION,
        appCommit: resolveCloudTrackingAppCommit(effectiveTrackingEnv),
        env: cloudTracking.env(),
      },
      200,
    );
  });

  app.get(healthPaths.live, (c) => {
    c.header(CUTOVER_GENERATION_HEADER, cloudGeneration);
    return c.json({ ok: true, status: 'live', service: 'api', version: VERSION, ts: Date.now() }, 200);
  });

  app.get(healthPaths.ready, async (c) => {
    c.header(CUTOVER_GENERATION_HEADER, cloudGeneration);
    const report = await checkReadiness();
    return c.json(report, report.ok ? 200 : 503);
  });

  app.get('/api/health', async (c) => {
    c.header(CUTOVER_GENERATION_HEADER, cloudGeneration);
    const report = await checkReadiness();
    return c.json(
      {
        ...report,
        env: cloudTracking.env(),
        appVersion: VERSION,
        appCommit: resolveCloudTrackingAppCommit(effectiveTrackingEnv),
        mcp: externalMcpCapabilities,
      },
      report.ok ? 200 : 503,
    );
  });

  app.get('/motion-api/health', async (c) => {
    const report = await checkReadiness();
    return c.json(
      {
        ...report,
        mcp: externalMcpCapabilities,
      },
      report.ok ? 200 : 503,
    );
  });
  app.on('GET', [LEGACY_API_PREFIX, CLOUD_API_PREFIX].map(prefix => `${prefix}/capabilities`),
    () => serveStudioManifest(runtimeRoot));

  // Cutover handoff and legacy route compatibility.
  app.use('*', async (c, next) => {
    c.header(CUTOVER_GENERATION_HEADER, cloudGeneration);
    await next();
    try {
      c.res.headers.set(CUTOVER_GENERATION_HEADER, cloudGeneration);
    } catch {
      // Ignore immutable upstream responses.
    }
  });

  // Workers authenticate with a delivery lease after global tracing and host isolation.
  if (config.TRAILER_RECORDING_MODE === 'scoped' || config.TRAILER_RECORDING_MODE === 'drain') {
    const trailerRuntime = deps.trailerRuntime;
    if (!trailerRuntime) throw new Error('Missing trailer runtime');
    app.post(TRAILER_ENDPOINT + '/:action', c => trailerRuntime.handle(c.req.raw));
  }

  app.get('/api/cutover-status', (c) => respondCompletedCutoverStatus(c, config.APP_PUBLIC_ORIGIN));
  app.get('/motion-api/cutover-status', (c) => respondCompletedCutoverStatus(c, config.APP_PUBLIC_ORIGIN));

  const respondGithubStars = createStarsHandler(deps.starsCache, logger);
  app.get('/api/github-stars', respondGithubStars);
  app.get('/motion-api/github-stars', respondGithubStars);

  const preparePage = createPageRollout(config, authStore, authCache);
  registerLegacyPageRedirects(app, { config, preparePage, designStudioEnabled, gameStudioEnabled: isCloudBridgeEnabled(config), motionLane });

  // -------------------------------------------------------------------------
  // 2. Auth & OAuth 2.1 Routes (`/auth/*`, `/.well-known/*`, `/oauth/*`, `/motion-api/tokens*`)
  // -------------------------------------------------------------------------

  if (runtimeProductId === 'opengame') {
    app.all('/api/onboarding/*', (c) =>
      c.json({ code: 'EXTERNAL_AGENT_UNAVAILABLE', error: externalAgentUnavailable }, 404));
  }

  mountLegacyHostHandoff(app, authDeps);
  app.route('/', createAuthRoutes({
    ...authDeps, motionLane,
    authRateLimiter: requestRateLimiter,
    cloudTracking,
    onBrowserLogout: stopPilotSessionsOnLogout(() => (config.OPENGAME_INTERNAL_API_TOKEN ? cloudBridge : null), config.APP_MERGED_SITE_ORIGIN ? authStore : undefined),
    ...(externalOpenDesignClient
      ? {
          onUserLogout: async (identity: { userId: string; appUserId?: string | null; authUserId?: string | null }) => {
            await externalOpenDesignClient.revokeShareAuthUserSessions({
              appUserId: identity.appUserId ?? identity.userId,
              authUserId: identity.authUserId ?? null,
            });
          },
        }
      : {}),
    onPatRevoked: async tokenId => {
      await authCache.del(amrPilotPatCacheKey(tokenId)).catch(() => {});
      if (config.OPENGAME_INTERNAL_API_TOKEN && cloudBridge) {
        await (await cloudBridge).stopPilotSession(amrPilotPatSessionKey(tokenId));
      }
    },
  }));

  if (config.OPENGAME_SESSION_RESOLVE_TOKEN) {
    app.route('/', createInternalSessionRoutes({
      config,
      db,
      store: authStore,
      cache: authCache,
      ...(amrIdentity ? { amrIdentity } : {}),
    }));
  }

  // -------------------------------------------------------------------------
  // 3. Streamable HTTP MCP (`/mcp` — Strict Bearer-Only Auth + 10 MiB Limit)
  // -------------------------------------------------------------------------

  const mcpSessionStore = deps.mcpSessionStore ?? new InMemoryMcpSessionStore();
  if (isGame) app.all('/games/preview/*', c => c.notFound());
  app.route(
    '/',
    createMcpHttpRoutes({
      config,
      auth: authDeps,
      dispatcher: mcpDispatcher,
      externalGameTool,
      sessionStore: mcpSessionStore,
      eventBus,
      rateLimiter: deps.rateLimiter,
      logger,
      isSynthetic: isTrustedSynthetic,
    }),
  );
  if (deps.pilotSkillBundleStore) app.route('/', createPilotSkillBundleRoute({ config, store: deps.pilotSkillBundleStore, authStore, rateLimiter: deps.rateLimiter }));

  // -------------------------------------------------------------------------
  // 4. Static Design System, Studio Assets, MCP UI & Read-Only Vendor GSAP
  // -------------------------------------------------------------------------

  const allowSourcemaps = config.NODE_ENV !== 'production';
  const browserObservabilityConfig = studioWebObservability(config, runtimeRoot, {
    isGame,
    origin: appOriginUrl,
    previewOrigin: previewHostIsolationEnabled && previewOriginUrl ? previewOriginUrl.origin : null,
  });

  const archive = config.STUDIO_ASSET_ARCHIVE_ENABLED ? createStudioAssetFallback(storage, logger) : null;
  const handleStaticPath = async (c: Context) => {
    const pathname = new URL(c.req.url).pathname;
    const response = await serveStaticAsset(
      pathname,
      runtimeRoot,
      c.req.method === 'HEAD',
      {
        allowSourcemaps,
        ifNoneMatch: c.req.header('if-none-match'),
        acceptEncoding: c.req.header('accept-encoding'),
      },
    );
    if (archive && response?.status === 404) {
      return await archive(pathname, c.req.method, c.req.raw.headers) ?? response;
    }
    if (response) return response;
    return c.notFound();
  };

  app.get('/design-system', handleStaticPath);
  app.get('/design-system/*', handleStaticPath);
  app.get('/web/design-system/*', handleStaticPath);
  app.get('/favicon.svg', handleStaticPath);
  app.get('/editor-assets/*', handleStaticPath);
  app.get('/guide-assets/*', handleStaticPath);
  app.get('/web/catalog/*', handleStaticPath);
  app.get('/web/inline-video.html', handleStaticPath);
  app.get('/web/inline-video.css', handleStaticPath);
  app.get('/web/inline-video.js', handleStaticPath);
  app.get('/web/inline-video-notices.txt', handleStaticPath);
  mountOpentvStaticApp(app, {
    mergedSite: config,
    runtimeRoot,
    documentHeaders: documentPolicy(appOriginUrl.origin, true),
    allowSourcemaps,
    // Require explicit runtime SENTRY_WEB_DSN opt-in for OpenTV while preserving managed-site isolation.
    observabilityConfig: config.SENTRY_WEB_DSN?.trim() ? browserObservabilityConfig : null,
    getTrackingConfig: () => cloudTracking.browserConfig(),
  });
  app.get('/web/final-video-component.js', handleStaticPath);
  app.get('/mcp-ui/template-recommendations/*', handleStaticPath);

  // Public cloud install guide (`/install.md`) and stateless onboarding endpoints (`/api/onboarding/*`).
  app.route('/', createOnboardingRoutes({ config, runtimeRoot }));

  // -------------------------------------------------------------------------
  // 5. Template Catalog Routes (Mounted at BOTH `/api` and `/motion-api`)
  //    Read-only catalog discovery is public; clone/open require authenticated workspace.
  // -------------------------------------------------------------------------

  app.use('/api/templates/:id/clone', authWithWelcome);
  app.use('/api/templates/:id/open', authWithWelcome);
  app.use('/motion-api/templates/:id/clone', authWithWelcome);
  app.use('/motion-api/templates/:id/open', authWithWelcome);

  app.route('/api', createCatalogRoutes({ catalog, logger, basePath: '', cloudTracking, workUsableMilestones }));
  app.route('/motion-api', createCatalogRoutes({ catalog, logger, basePath: '', cloudTracking, workUsableMilestones }));
  mountSocialTemplateRoutes(app, socialCatalog, logger);

  // -------------------------------------------------------------------------
  // 6. Authenticated Cloud Integration, Runtime, Connect & Telemetry Endpoints
  // -------------------------------------------------------------------------

  const buildIntegrationPayload = (auth?: AuthContext) =>
    buildCloudIntegrationInfo({
      publicOrigin: config.APP_PUBLIC_ORIGIN,
      product: runtimeProductId,
      version: VERSION,
      ...(auth ? { workspaceId: auth.workspaceId } : {}),
      authMode: config.AUTH_MODE,
      oauth2Enabled: true,
      patEnabled: config.PAT_AUTH_ENABLED,
      authorizationServerUrl: oauth21.issuer,
      resourceMetadataUrl: oauth21.resourceMetadataUrl,
      tools: cloudTools.map(tool => ({ name: tool.name, description: tool.description })),
    });

  app.get('/motion-api/integration', authWithWelcome, (c) => {
    return c.json(buildIntegrationPayload(getAuthContext(c)));
  });
  app.get('/api/integration', authWithWelcome, (c) => {
    return c.json(buildIntegrationPayload(getAuthContext(c)));
  });
  // Public read-only cloud MCP discovery (no workspaceId or private user data) so guests on
  // `/mcp-setup` still receive the deployment's Streamable HTTP endpoint and `/install.md` guide.
  app.get('/connect/integration', (c) => {
    return c.json(buildIntegrationPayload(), 200, {
      'Cache-Control': 'public, max-age=60',
    });
  });

  app.get('/connect/config', (c) => {
    const info = buildIntegrationPayload();
    const host = integrationHost(c.req.query('host') ?? null);
    const configFile = integrationConfig(info, host);
    return new Response(configFile.text, {
      status: 200,
      headers: {
        'Content-Type': configFile.contentType,
        'Content-Disposition': `attachment; filename="${configFile.filename}"`,
        'Cache-Control': 'public, max-age=60',
      },
    });
  });

  // Backwards-compatible `/connect/guide` entry:
  // - Browser HTML navigation redirects to the interactive `/mcp-setup` page.
  // - Agent / CLI / non-HTML requests receive the public origin-bound `/install.md` guide directly
  //   without requiring authentication so legacy handoff links still install cleanly.
  app.get('/connect/guide', async (c) => {
    const accept = (c.req.header('accept') ?? '').toLowerCase();
    const prefersHtml =
      accept.includes('text/html') &&
      !accept.includes('text/markdown') &&
      !accept.includes('text/plain');
    if (prefersHtml) {
      const rawHost = c.req.query('host');
      const targetUrl = new URL('/mcp-setup', 'https://utm.local');
      if (rawHost) {
        targetUrl.searchParams.set('host', integrationHost(rawHost));
      }
      for (const utmKey of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const) {
        const incoming = sanitizeV2ShortText(c.req.query(utmKey), 128);
        if (incoming) targetUrl.searchParams.set(utmKey, incoming);
      }
      const target = appendLocalAgentUtm(`${targetUrl.pathname}${targetUrl.search}`, {
        clientName: rawHost,
        medium: 'connect_guide',
        content: 'connect_guide',
      });
      c.header('Vary', 'Accept');
      c.header('Cache-Control', 'no-store');
      return c.redirect(target, 302);
    }
    const markdown = await renderCloudInstallGuide({
      product: runtimeProductId,
      runtimeRoot,
      publicOrigin: config.APP_PUBLIC_ORIGIN,
    });
    return new Response(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        Vary: 'Accept',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/motion-api/runtime', authMiddleware, (c) => {
    return c.json({
      ready: true,
      managed: false,
      mode: 'cloud-container',
      capabilities: { media: true, export: true },
    });
  });

  const TRACKING_RATE_LIMIT_PER_MIN = 60;
  const TRACKING_GLOBAL_LIMIT_PER_MIN = 1200;
  const checkTrackingRateLimit = (rawIp: string): Promise<boolean> =>
    requestRateLimiter.allow('tracking', rawIp, {
      perKeyLimit: TRACKING_RATE_LIMIT_PER_MIN,
      globalLimit: TRACKING_GLOBAL_LIMIT_PER_MIN,
    });

  app.get('/motion-api/tracking', (c) => {
    return c.json(cloudTracking.browserConfig());
  });
  app.options('/motion-api/tracking', (c) => {
    const originHeader = c.req.header('origin');
    const allowedTrackingOrigins = new Set([appOriginUrl.origin, shareOrigin.origin]);
    if (originHeader && allowedTrackingOrigins.has(originHeader)) {
      c.header('Access-Control-Allow-Origin', originHeader);
      c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'content-type, x-od-device-id, x-od-surface, x-od-trace-id, x-openmotion-device-id');
      c.header('Vary', 'Origin');
    }
    return c.body(null, 204);
  });
  app.post('/motion-api/tracking', bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    const contentType = (c.req.header('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return c.json({ error: 'Content-Type must be application/json' }, 415);
    }
    const originHeader = c.req.header('origin');
    const requestOrigin = new URL(c.req.url).origin;
    const expectedOrigin = config.APP_PUBLIC_ORIGIN ? new URL(config.APP_PUBLIC_ORIGIN).origin : requestOrigin;
    const isShareOrigin = Boolean(originHeader && originHeader === shareOrigin.origin && shareOrigin.origin !== expectedOrigin);
    const secFetchSite = (c.req.header('sec-fetch-site') ?? '').trim().toLowerCase();
    const secFetchAllowed =
      secFetchSite === 'same-origin' ||
      (isShareOrigin && (secFetchSite === 'same-site' || secFetchSite === 'cross-site'));
    if (!secFetchAllowed) {
      return c.json({ error: 'Same-origin browser fetch required' }, 403);
    }
    if (originHeader && originHeader !== expectedOrigin && originHeader !== requestOrigin && !isShareOrigin) {
      return c.json({ error: 'Cross-origin tracking rejected' }, 403);
    }
    if (isShareOrigin && originHeader) {
      c.header('Access-Control-Allow-Origin', originHeader);
      c.header('Vary', 'Origin');
    }
    const ip = resolveTrustedClientIp(c, config.TRUST_PROXY_HOPS);
    if (!(await checkTrackingRateLimit(ip))) {
      return c.json({ error: 'Too many tracking requests' }, 429);
    }
    if (!cloudTracking.isEnabled()) {
      return c.json({ ok: true, accepted: false }, 202);
    }
    const body = await c.req.json().catch(() => null);
    const optionalAuth = await resolveOptionalTrackingAuth(authDeps, c.req.raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const bodyObj = body as Record<string, unknown>;
      const expectedAuthenticated =
        typeof bodyObj.expected_authenticated === 'boolean' ? bodyObj.expected_authenticated : undefined;
      const expectedAccountId =
        typeof bodyObj.expected_account_id === 'string' && bodyObj.expected_account_id.trim()
          ? bodyObj.expected_account_id.trim()
          : undefined;
      const expectedWorkspaceId =
        typeof bodyObj.expected_workspace_id === 'string' && bodyObj.expected_workspace_id.trim()
          ? bodyObj.expected_workspace_id.trim()
          : undefined;
      const actualAccountIds = new Set(
        optionalAuth ? [optionalAuth.appUserId, optionalAuth.userId].filter((v): v is string => Boolean(v)) : [],
      );
      const actualWorkspaceIds = new Set(
        optionalAuth
          ? [optionalAuth.workspaceId, optionalAuth.externalWorkspaceId].filter((v): v is string => Boolean(v))
          : [],
      );
      const staleIdentity =
        (expectedAuthenticated === false && Boolean(optionalAuth)) ||
        (expectedAuthenticated === true && !optionalAuth) ||
        (expectedAccountId !== undefined && (!optionalAuth || !actualAccountIds.has(expectedAccountId))) ||
        (expectedWorkspaceId !== undefined && (!optionalAuth || !actualWorkspaceIds.has(expectedWorkspaceId)));
      if (staleIdentity) {
        return c.json({ ok: true, accepted: false, acceptedCount: 0, dropped_stale_identity: true }, 202);
      }
    }
    const cookies = parseCookies(c.req.header('cookie'));
    const rawDeviceId =
      (body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { device_id?: unknown }).device_id
        : undefined) ??
      c.req.header(V2_HEADER_NAMES.deviceId) ??
      cookies[V2_COOKIE_NAMES.deviceId] ??
      c.req.header('x-openmotion-device-id');

    // Only pass coarse edge geo headers to collector (raw IP is NEVER stored or forwarded).
    const geoHeaders: Record<string, string | undefined> = {
      'cf-ipcountry': c.req.header('cf-ipcountry'),
      'x-vercel-ip-country': c.req.header('x-vercel-ip-country'),
      'cloudfront-viewer-country': c.req.header('cloudfront-viewer-country'),
      'x-geo-country': c.req.header('x-geo-country'),
      'x-country-code': c.req.header('x-country-code'),
      'cf-region-code': c.req.header('cf-region-code'),
      'cf-region': c.req.header('cf-region'),
      'x-vercel-ip-country-region': c.req.header('x-vercel-ip-country-region'),
      'cloudfront-viewer-country-region': c.req.header('cloudfront-viewer-country-region'),
      'x-geo-region': c.req.header('x-geo-region'),
      'x-region-code': c.req.header('x-region-code'),
    };
    const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
    const acceptedCount = cloudTracking.acceptBrowserBatch(body, {
      accountId: optionalAuth ? (optionalAuth.appUserId ?? optionalAuth.userId) : null,
      externalWorkspaceId: optionalAuth?.externalWorkspaceId ?? null,
      workspaceType: optionalAuth ? (optionalAuth.workspaceType ?? 'personal') : 'none',
      email: optionalAuth?.email ?? null,
      deviceId: typeof rawDeviceId === 'string' ? rawDeviceId : null,
      userAgent: c.req.header('user-agent') ?? null,
      origin: originHeader ?? null,
      host: forwardedHost || c.req.header('host') || null,
      headers: geoHeaders,
      traceId: c.req.header(V2_HEADER_NAMES.traceId) ?? c.req.header('x-request-id') ?? null,
      surface: 'cloud_web',
      isSynthetic: c.get('isSynthetic'),
      doNotTrack: c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1',
    });
    return c.json({ ok: true, accepted: acceptedCount > 0, acceptedCount }, 202);
  });

  // The request logger automatically attaches Lens session and trace identifiers.
  const stabilityLogger = createLogger({
    level: config.LOG_LEVEL, bindings: { service: 'api', role: 'api' }, sink: deps.stabilityLogSink,
  });
  initBrowserStabilitySignals(config.APP_PRODUCT, stabilitySurface);
  initMotionExportMetrics(stabilitySurface);

  for (const prefix of ['/motion-api', '/cloud-api']) {
    app.post(`${prefix}/tracking/stability-signal`, bodyLimit({
      maxSize: 256,
      onError: (c) => c.json({ error: 'Payload too large' }, 413),
    }), async (c) => {
      if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) {
        return c.json({ error: 'Content-Type must be application/json' }, 415);
      }
      const origin = c.req.header('origin');
      const requestOrigin = new URL(c.req.url).origin;
      const expectedOrigin = config.APP_PUBLIC_ORIGIN ? new URL(config.APP_PUBLIC_ORIGIN).origin : requestOrigin;
      if (c.req.header('sec-fetch-site') !== 'same-origin' || (origin && origin !== expectedOrigin)) {
        return c.json({ error: 'Same-origin browser fetch required' }, 403);
      }
      if (
        !cloudTracking.isEnabled() ||
        c.req.header('dnt') === '1' ||
        c.req.header('sec-gpc') === '1' ||
        !cloudTracking.allowsBrowserOrigin(origin ?? c.req.header('host') ?? requestOrigin, { recordMetric: false })
      ) {
        return c.body(null, 204);
      }
      const ip = resolveTrustedClientIp(c, config.TRUST_PROXY_HOPS);
      if (!(await checkTrackingRateLimit(ip))) return c.json({ error: 'Too many tracking requests' }, 429);
      // fail-open: malformed JSON returns null for explicit 400 validation below
      const raw = await c.req.json().catch(() => null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return c.json({ error: 'Invalid stability signal' }, 400);
      }
      const keys = Object.keys(raw as Record<string, unknown>);
      const signal = (raw as { signal?: unknown }).signal;
      // Older clients and auth beacons send only the signal. Only draft loss can add context.
      const context = (raw as { context?: unknown }).context;
      const legacy = keys.length === 1 && keys[0] === 'signal';
      const enriched = keys.length === 2 && keys.includes('signal') && keys.includes('context') &&
        signal === 'editor_draft_lost' && isEditorDraftLostContext(context);
      if (!isBrowserStabilitySignal(signal) || (!legacy && !enriched)) {
        return c.json({ error: 'Invalid stability signal' }, 400);
      }
      const synthetic = (c.req.header('x-od-synthetic') ?? '').trim().toLowerCase();
      if (synthetic !== '1' && synthetic !== 'true') {
        recordBrowserStabilitySignal({ signal, product: config.APP_PRODUCT, surface: stabilitySurface });
        if (enriched) stabilityLogger.info('editor_draft_lost', context);
      }
      return c.body(null, 204);
    });

    app.post(`${prefix}/tracking/webmcp`, bodyLimit({ maxSize: 2048 }), async (c) => {
      if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) {
        return c.json({ error: 'Content-Type must be application/json' }, 415);
      }
      const origin = c.req.header('origin');
      const requestOrigin = new URL(c.req.url).origin;
      const expectedOrigin = config.APP_PUBLIC_ORIGIN ? new URL(config.APP_PUBLIC_ORIGIN).origin : requestOrigin;
      if (c.req.header('sec-fetch-site') !== 'same-origin' || (origin && origin !== expectedOrigin)) {
        return c.json({ error: 'Same-origin browser fetch required' }, 403);
      }
      if (!cloudTracking.isEnabled() || c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1' ||
        !cloudTracking.allowsBrowserOrigin(origin ?? c.req.header('host') ?? requestOrigin)) {
        return c.json({ accepted: false }, 202);
      }
      const ip = resolveTrustedClientIp(c, config.TRUST_PROXY_HOPS);
      if (!(await checkTrackingRateLimit(ip))) return c.json({ error: 'Too many tracking requests' }, 429);

      const report = parseWebMcpTrackingReport(await c.req.json().catch(() => null));
      if (!report) return c.json({ error: 'Invalid WebMCP tracking report' }, 400);
      const auth = await resolveOptionalTrackingAuth(authDeps, c.req.raw);
      const cookies = parseCookies(c.req.header('cookie'));
      const accepted = cloudTracking.trackToolCallFinished({
        accountId: auth?.appUserId ?? auth?.userId,
        workspaceId: auth?.externalWorkspaceId,
        workspaceType: auth?.workspaceType,
        email: auth?.email,
        deviceId: c.req.header(V2_HEADER_NAMES.deviceId) ?? cookies[V2_COOKIE_NAMES.deviceId],
        studio: report.studio,
        workType: report.props.work_id && report.studio !== 'super_agent' ? report.studio : 'none',
        surface: 'cloud_web',
        traceId: c.req.header(V2_HEADER_NAMES.traceId) ?? report.props.tool_call_id,
      }, report.props);
      return c.json({ accepted }, 202);
    });
  }

  app.route('/motion-api/user-feedback', createUserFeedbackRoutes({
    authenticate: authMiddleware,
    authStore,
    amrIdentity,
    limiter: requestRateLimiter,
    trustProxyHops: config.TRUST_PROXY_HOPS,
    save: createFeedbackStore(db),
  }));

  if (htmlCommunityEnabled) mountHtmlCommunityApiRoutes(app, { db: deps.db, htmlAgent, authDeps, service: htmlCommunityService, authenticate: authMiddleware, authStore, gateway, limiter: requestRateLimiter, config, shareOrigin: shareOrigin.origin, appOrigin: appOriginUrl.origin, previewHostIsolationEnabled });

  // POST /motion-api/feedback — Authoritative server persistence + `feedback_submitted` emission.
  // Stores optional free-text `note` strictly in first-party PG (`work_feedback`) and NEVER emits it to analytics.
  app.post('/motion-api/feedback', authWithWelcome, bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
    const auth = getAuthContext(c);
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Expected JSON object' }, 400);
    }
    const feedbackScene =
      typeof raw.feedbackScene === 'string' && (V2_FEEDBACK_SCENES as readonly string[]).includes(raw.feedbackScene)
        ? (raw.feedbackScene as V2FeedbackScene)
        : null;
    const action =
      typeof raw.action === 'string' && (V2_FEEDBACK_ACTIONS as readonly string[]).includes(raw.action)
        ? (raw.action as V2FeedbackAction)
        : 'rate';
    if (!feedbackScene) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'Invalid feedbackScene' }, 400);
    }

    const workId = sanitizeV2EntityId(typeof raw.workId === 'string' ? raw.workId : undefined);
    const chatId = sanitizeV2EntityId(typeof raw.chatId === 'string' ? raw.chatId : undefined);
    const turnId = sanitizeV2EntityId(typeof raw.turnId === 'string' ? raw.turnId : undefined);
    const exportId = sanitizeV2EntityId(typeof raw.exportId === 'string' ? raw.exportId : undefined);
    if (feedbackScene === 'turn' && (!chatId || !turnId)) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'chatId and turnId are required for turn feedback' }, 400);
    }
    if (feedbackScene === 'export' && !exportId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'exportId is required for export feedback' }, 400);
    }

    const rawRating = typeof raw.rating === 'string' ? raw.rating : undefined;
    const rating: V2FeedbackRating | undefined =
      action === 'clear'
        ? 'none'
        : rawRating && (V2_FEEDBACK_RATINGS as readonly string[]).includes(rawRating)
          ? (rawRating as V2FeedbackRating)
          : undefined;
    const score =
      action !== 'clear' && typeof raw.score === 'number' && Number.isInteger(raw.score) && raw.score >= 0 && raw.score <= 10
        ? raw.score
        : undefined;
    if (action !== 'clear' && (feedbackScene === 'turn' || feedbackScene === 'work') && !rating) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'rating is required for turn/work feedback' }, 400);
    }
    if (action !== 'clear' && feedbackScene === 'export' && score === undefined) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'score (0-10) is required for export feedback' }, 400);
    }

    const reasonTags: V2FeedbackReasonTag[] =
      action !== 'clear' && Array.isArray(raw.reasonTags)
        ? [...new Set(
            raw.reasonTags.filter(
              (tag): tag is V2FeedbackReasonTag =>
                typeof tag === 'string' && (V2_FEEDBACK_REASON_TAGS as readonly string[]).includes(tag),
            ),
          )].slice(0, 10)
        : [];
    const note =
      action !== 'clear' && typeof raw.note === 'string' && raw.note.trim()
        ? raw.note.trim().slice(0, 4000)
        : undefined;

    const submissionId = randomUUID();
    const actorAccountId = auth.appUserId ?? auth.userId;
    const allowedWorkspaceIds = new Set(
      [auth.workspaceId, auth.externalWorkspaceId].filter((value): value is string => Boolean(value)),
    );
    const allowedAccountIds = new Set(
      [actorAccountId, auth.userId].filter((value): value is string => Boolean(value)),
    );
    if (typeof db.select === 'function') {
      if (workId) {
        const [workRow] = await db
          .select({
            workspaceId: trackingWorks.workspaceId,
            authorAccountId: trackingWorks.authorAccountId,
          })
          .from(trackingWorks)
          .where(eq(trackingWorks.workId, workId))
          .limit(1);
        if (workRow) {
          const workspaceMatches = Boolean(workRow.workspaceId && allowedWorkspaceIds.has(workRow.workspaceId));
          const authorMatches = Boolean(workRow.authorAccountId && allowedAccountIds.has(workRow.authorAccountId));
          if (workRow.workspaceId ? !workspaceMatches : !authorMatches) {
            return c.json({ code: 'FORBIDDEN', error: 'Cannot submit feedback for another workspace work' }, 403);
          }
        } else if (isUuid(workId)) {
          const [projectRow] = await db
            .select({ workspaceId: projects.workspaceId })
            .from(projects)
            .where(eq(projects.id, workId))
            .limit(1);
          if (!projectRow) {
            return c.json({ code: 'NOT_FOUND', error: 'Referenced work was not found' }, 404);
          }
          if (projectRow.workspaceId !== auth.workspaceId) {
            return c.json({ code: 'FORBIDDEN', error: 'Cannot submit feedback for another workspace work' }, 403);
          }
        } else {
          return c.json({ code: 'NOT_FOUND', error: 'Referenced work was not found' }, 404);
        }
      }
      if (exportId) {
        if (!isUuid(exportId)) {
          return c.json({ code: 'NOT_FOUND', error: 'Referenced export job was not found' }, 404);
        }
        const [jobRow] = await db
          .select({ workspaceId: jobs.workspaceId, kind: jobs.kind })
          .from(jobs)
          .where(eq(jobs.id, exportId))
          .limit(1);
        if (!jobRow) {
          return c.json({ code: 'NOT_FOUND', error: 'Referenced export job was not found' }, 404);
        }
        if (jobRow.workspaceId !== auth.workspaceId) {
          return c.json({ code: 'FORBIDDEN', error: 'Cannot submit feedback for another workspace export' }, 403);
        }
        if (jobRow.kind !== 'export_render') {
          return c.json({ code: 'FORBIDDEN', error: 'Referenced job is not an export job' }, 403);
        }
      }
      if (turnId) {
        const [turnRow] = await db
          .select({
            chatId: trackingTurnRuns.chatId,
            accountId: trackingTurnRuns.accountId,
            workspaceId: trackingTurnRuns.workspaceId,
            workspaceType: trackingTurnRuns.workspaceType,
          })
          .from(trackingTurnRuns)
          .where(eq(trackingTurnRuns.turnId, turnId))
          .limit(1);
        if (!turnRow) {
          return c.json({ code: 'NOT_FOUND', error: 'Referenced turn was not found' }, 404);
        }
        const accountMatches = Boolean(turnRow.accountId && allowedAccountIds.has(turnRow.accountId));
        const personalUnboundMatch =
          turnRow.workspaceId === null &&
          auth.externalWorkspaceId == null &&
          (auth.workspaceType ?? 'personal') === 'personal' &&
          turnRow.workspaceType === 'personal';
        const workspaceMatches =
          Boolean(turnRow.workspaceId && allowedWorkspaceIds.has(turnRow.workspaceId)) ||
          personalUnboundMatch;
        if (!accountMatches || !workspaceMatches) {
          return c.json({ code: 'FORBIDDEN', error: 'Cannot submit feedback for another user or workspace turn' }, 403);
        }
        if (chatId && turnRow.chatId && turnRow.chatId !== chatId) {
          return c.json({ code: 'INVALID_ARGUMENT', error: 'turnId does not belong to the specified chatId' }, 400);
        }
      }
    }
    const rawDefaultFeedbackId =
      feedbackScene === 'turn'
        ? `turn:${actorAccountId}:${chatId}:${turnId}`
        : feedbackScene === 'export'
          ? `export:${actorAccountId}:${exportId}`
          : `work:${actorAccountId}:${workId ?? submissionId}`;
    const defaultFeedbackId =
      rawDefaultFeedbackId.length <= 128
        ? rawDefaultFeedbackId
        : `${feedbackScene}:${createHash('sha256').update(rawDefaultFeedbackId).digest('hex').slice(0, 48)}`;
    const feedbackId =
      sanitizeV2EntityId(typeof raw.feedbackId === 'string' ? raw.feedbackId : undefined) ??
      defaultFeedbackId;
    const actorPersistedWorkspaceId = auth.externalWorkspaceId ?? null;
    if (typeof db.select === 'function' && typeof raw.feedbackId === 'string') {
      const [existingFeedback] = await db
        .select({
          accountId: workFeedback.accountId,
          workspaceId: workFeedback.workspaceId,
          feedbackScene: workFeedback.feedbackScene,
          workId: workFeedback.workId,
          turnId: workFeedback.turnId,
          exportId: workFeedback.exportId,
        })
        .from(workFeedback)
        .where(eq(workFeedback.feedbackId, feedbackId))
        .limit(1);
      if (existingFeedback) {
        const ownerMatches =
          existingFeedback.accountId === actorAccountId &&
          (existingFeedback.workspaceId ?? null) === actorPersistedWorkspaceId;
        const targetMatches =
          existingFeedback.feedbackScene === feedbackScene &&
          (existingFeedback.workId ?? null) === (workId ?? null) &&
          (existingFeedback.turnId ?? null) === (turnId ?? null) &&
          (existingFeedback.exportId ?? null) === (exportId ?? null);
        if (!ownerMatches || !targetMatches) {
          return c.json(
            { code: 'FORBIDDEN', error: 'Feedback item belongs to another account, workspace, or target object' },
            403,
          );
        }
      }
    }
    const workType = normalizeWorkType(
      typeof raw.workType === 'string'
        ? raw.workType
        : feedbackScene === 'export'
          ? 'motion'
          : 'none',
    );
    const studio = normalizeStudio(
      typeof raw.studio === 'string'
        ? raw.studio
        : workType === 'game'
          ? 'game'
          : workType === 'motion'
            ? 'motion'
            : 'none',
    );

    if (!activeCloudBridgeTrackingHooks) {
      return c.json({ code: 'SERVICE_UNAVAILABLE', error: 'Feedback service unavailable' }, 503);
    }

    await activeCloudBridgeTrackingHooks.onFeedbackSubmitted(
      {
        accountId: actorAccountId,
        externalWorkspaceId: actorPersistedWorkspaceId,
        workspaceType: auth.workspaceType ?? 'personal',
        email: auth.email ?? null,
        traceId: c.req.header(V2_HEADER_NAMES.traceId) ?? submissionId,
      },
      {
        submissionId,
        feedbackId,
        feedbackScene,
        action,
        ...(rating ? { rating } : {}),
        ...(score !== undefined ? { score } : {}),
        ...(reasonTags.length > 0 ? { reasonTags } : {}),
        ...(note ? { note } : {}),
        ...(workId ? { workId } : {}),
        workType,
        studio,
        ...(chatId ? { chatId } : {}),
        ...(turnId ? { turnId } : {}),
        ...(exportId ? { exportId } : {}),
      },
    );

    return c.json({ ok: true, submissionId, feedbackId }, 201);
  });

  // Internal Tracking v2 Dimension Exports, Lost Reconciliation, and Offline Turn Labeling
  const requireInternalTrackingAuth = (c: Context): Response | null => {
    const expectedToken = config.OPENGAME_INTERNAL_API_TOKEN ?? config.OPENDESIGN_INTERNAL_API_TOKEN;
    if (!expectedToken) {
      return c.json({ code: 'SERVICE_UNAVAILABLE', error: 'Internal API token not configured' }, 503);
    }
    const authHeader = c.req.header('authorization') ?? '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken = c.req.header('x-internal-token')?.trim() ?? '';
    const candidate = headerToken || bearer;
    if (!candidate || !timingSafeStringEqual(candidate, expectedToken)) {
      return c.json({ code: 'UNAUTHORIZED', error: 'Invalid internal token' }, 401);
    }
    return null;
  };

  // Read-only scope. The reporting job must never need the internal admin token.
  app.get('/internal/tracking/pilot-delivery', async (c) => {
    const token = config.APP_TRACKING_PILOT_REPORT_TOKEN;
    const firstFullDay = config.APP_TRACKING_PILOT_FIRST_FULL_DAY;
    if (!token || !firstFullDay) return c.json({ code: 'SERVICE_UNAVAILABLE' }, 503);
    const auth = c.req.header('authorization') ?? '';
    if (!timingSafeStringEqual(auth, `Bearer ${token}`)) return c.json({ code: 'UNAUTHORIZED' }, 401);
    c.header('Cache-Control', 'no-store');
    return c.json(await pilotDeliveryReport(db, firstFullDay));
  });

  app.get('/internal/tracking/dimensions/works', async (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    const opts = parseDimensionPaginationQuery({
      limit: c.req.query('limit'),
      cursor: c.req.query('cursor'),
      updated_since: c.req.query('updated_since'),
    });
    const page = await exportWorksDimension(db, opts);
    return c.json({ table: 'works', ...page });
  });
  app.get('/internal/tracking/dimensions/shares', async (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    const opts = parseDimensionPaginationQuery({
      limit: c.req.query('limit'),
      cursor: c.req.query('cursor'),
      updated_since: c.req.query('updated_since'),
    });
    const page = await exportSharesDimension(db, opts);
    return c.json({ table: 'shares', ...page });
  });
  app.get('/internal/tracking/dimensions/internal-principals', (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    return c.json({ table: 'internal_principals', rows: exportInternalPrincipalsDimension(effectiveTrackingEnv) });
  });
  app.get('/internal/tracking/dimensions/contract-enums', (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    return c.json({ table: 'contract_enums', rows: exportContractEnumsDimension() });
  });
  app.post('/internal/tracking/reconcile-lost', async (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    const result = await reconcileLostCloudTasks({
      db,
      cloudTracking,
      turnLostTimeoutMs: resolveTurnLostTimeoutMs(config.PILOT_TURN_TIMEOUT_MINUTES),
    });
    return c.json({ ok: true, ...result });
  });
  app.post('/internal/tracking/label-turns', async (c) => {
    const denied = requireInternalTrackingAuth(c);
    if (denied) return denied;
    const rawBody = await c.req.json().catch(() => null);
    const body = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) ? rawBody : {}) as {
      date?: unknown;
      labelVersion?: unknown;
      successSampleRate?: unknown;
      pruneExpired?: unknown;
    };
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString().slice(0, 10);
    const targetDate = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : yesterday;
    const records = await turnColdArchive.readRecordsForDate(targetDate);
    const enrichedRecords = await enrichTurnArchiveRecordsForLabeling({
      db,
      records,
    });
    const labeled = await runOfflineTurnLabelingBatch({
      records: enrichedRecords,
      cloudTracking,
      labelVersion: typeof body.labelVersion === 'string' && body.labelVersion.trim() ? body.labelVersion.trim() : 'v2.0',
      successSampleRate:
        typeof body.successSampleRate === 'number' && Number.isFinite(body.successSampleRate)
          ? body.successSampleRate
          : 0.1,
    });
    const pruned = body.pruneExpired === false ? 0 : await turnColdArchive.pruneExpired();
    return c.json({ ok: true, date: targetDate, ...labeled, pruned });
  });
  const trackingPreferencesPayload = () => {
    const enabled = cloudTracking.isEnabled();
    return {
      enabled,
      preference: enabled,
      locked: true,
      reason: enabled ? ('deployment' as const) : ('environment' as const),
    };
  };
  app.get('/motion-api/tracking/preferences', authMiddleware, (c) => {
    return c.json(trackingPreferencesPayload());
  });
  app.put('/motion-api/tracking/preferences', authMiddleware, (c) => {
    return c.json(trackingPreferencesPayload());
  });
  app.post('/motion-api/tracking/preferences', authMiddleware, (c) => {
    return c.json(trackingPreferencesPayload());
  });
  app.post('/motion-api/diagnostics', authMiddleware, (c) => {
    return c.json({ ok: true, mode: 'cloud-container', version: VERSION });
  });
  app.post('/motion-api/diagnostics/events', authMiddleware, (c) => {
    return c.json({ ok: true }, 202);
  });

  // POST /motion-api/phase1/call — Studio bridge delegating directly to the canonical MCP tool dispatcher.
  app.post(phaseOneCallPath, authWithWelcome, createPhase1CallHandler({
    getAuth: (c) => getAuthContext(c),
    resolveActiveProjectId: async (auth) => (await workspace.getCatalog(auth).catch(() => null))?.activeId ?? '',
    // Deferred so this registration may precede the resolver's own initialization below.
    resolveActiveAgentTurn: (auth, projectId) => resolveActiveAgentTurn(auth, projectId),
    dispatch: (toolName, toolArgs, ctx) => mcpDispatcher.dispatch(toolName, toolArgs, ctx),
  }));

  // GET /motion-api/generations & POST /motion-api/generations/:id/cancel — Studio media generation polling/cancel aliases.
  app.get('/motion-api/generations', authWithWelcome, async (c) => {
    const auth = getAuthContext(c);
    if (!hasScope(auth, 'assets:read')) {
      throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: assets:read', {
        status: 403,
        applied: false,
      });
    }
    const projectId = c.req.query('projectId') || undefined;
    const limitRaw = c.req.query('limit');
    const offsetRaw = c.req.query('offset');
    const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : undefined;
    const offset = offsetRaw !== undefined ? Number.parseInt(offsetRaw, 10) : undefined;
    const list = await mediaJobs.listJobs(auth, {
      projectId,
      limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
      offset: offset !== undefined && Number.isFinite(offset) ? offset : undefined,
    });
    return c.json(list, 200);
  });

  app.post('/motion-api/generations/:id/cancel', authWithWelcome, async (c) => {
    const auth = getAuthContext(c);
    assertWorkspaceWritable(auth);
    if (!hasScope(auth, 'media:generate')) {
      throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: media:generate', {
        status: 403,
        applied: false,
      });
    }
    if (!hasMinRole(auth, 'editor')) {
      throw new CloudError('FORBIDDEN', 'Workspace editor role or higher is required', {
        status: 403,
        applied: false,
      });
    }
    const jobId = c.req.param('id') ?? '';
    const result = await mediaJobs.cancelJob(auth, jobId);
    return c.json(result, 200);
  });

  // -------------------------------------------------------------------------
  // 7. Authenticated Product Routes (`/motion-api/*`)
  // -------------------------------------------------------------------------

  // Note: In Hono, `/prefix/*` matches both `/prefix` and `/prefix/...`, so register once per prefix.
  app.use('/motion-api/projects/*', authWithWelcome);
  app.use('/motion-api/project/*', authWithWelcome);
  app.use('/motion-api/preview/*', authWithWelcome);
  app.use('/motion-api/sessions/*', authWithWelcome);
  app.use('/motion-api/project-archives/*', authWithWelcome);
  app.use('/motion-api/exports/*', authWithWelcome);
  app.use('/motion-api/render/*', authWithWelcome);
  const oneTapEnabled = Boolean(
    config.AUTH_MODE === 'oidc' && authDeps.amrIdentity?.isOneTapConfigured(),
  );

  app.use('/motion-api/models/*', async (c, next) => {
    const isPublicCatalogRead =
      c.req.method === 'GET' &&
      (c.req.path === `${modelPaths.root}/catalog` ||
        c.req.path === `${modelPaths.root}/status`);
    if (isPublicCatalogRead && config.AUTH_MODE === 'oidc') {
      const hasAuthHeader = c.req.header('authorization') !== undefined;
      const hasSessionCookie = Boolean(readBrowserSessionToken(parseCookies(c.req.header('cookie'))));
      if (!hasAuthHeader && !hasSessionCookie) {
        await next();
        return;
      }
      if (!hasAuthHeader && hasSessionCookie) {
        let authPassed = false;
        try {
          const authRes = await authWithWelcome(c, async () => {
            authPassed = true;
          });
          if (!authPassed) {
            if (authRes && authRes.status !== 401) {
              return authRes;
            }
            await next();
            return;
          }
        } catch (err) {
          if (!isCloudError(err) || err.status !== 401) {
            throw err;
          }
          await next();
          return;
        }
        await next();
        return;
      }
    }
    return authWithWelcome(c, next);
  });
  app.use('/motion-api/account/*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === accountPaths.signupOffer) {
      await next();
      return;
    }
    return authWithWelcome(c, next);
  });

  const resolveActiveAgentTurn = (auth: AuthContext, projectId: string) =>
    deps.resolveActiveAgentTurn
      ? deps.resolveActiveAgentTurn(auth, projectId)
      : findActiveMotionAgentTurn(db, auth.workspaceId, projectId);

  app.route(
    '/',
    createProjectsRouter({
      workspace,
      files,
      history,
      assetNames,
      workRounds,
      archives,
      catalog,
      exports: exportsService,
      resolveActiveAgentTurn,
      authStore,
      cloudTracking,
      workUsableMilestones,
      presence,
    }),
  );
  app.route('/', createSessionsRouter({ workspace, catalog, exports: exportsService, cloudTracking, workUsableMilestones }));
  app.route('/', createArchivesRouter({ archives, cloudTracking, workUsableMilestones, logger, lens }));
  if (imageUpload) app.put(imageUploadPath, c => imageUpload.put(c.req.raw));
  mountAssetRoutes(app, { auth: authWithWelcome, assetService: assets });
  mountMediaThreadRoutes(app, { auth: authWithWelcome, db });
  mountStudioProductRoutes(app, { config, authenticate: authWithWelcome, db });
  const workflowAppsRuntime = mountWorkflowAppsApi(app, { config, authenticate: authWithWelcome, db, assets, mediaJobs, listModels: (auth) => gateway.listMediaModels(gatewayCallContextFromAuth(auth)), storage, logger, startBackgroundLoop: Boolean(deps.startWorkflowAppRunner) });
  app.route('/', createLibraryUsageRoutes({ db, guard: assets.libraryQuota, auth: authWithWelcome }));
  app.route('/motion-api', createExportRoutes({ exportService: exportsService, isSynthetic: isTrustedSynthetic }));
  app.route(
    modelPaths.root,
    createModelRoutes({
      gateway,
      authStore,
      mediaJobs,
      consoleUrl: config.OPENDESIGN_CONSOLE_URL,
      balanceCircuitRedis: deps.balanceCircuitRedis,
    }),
  );
  const accountRoutes = createAccountRoutes({
    logger,
    config,
    cloudTools,
    authStore,
    gateway,
    amrIdentity,
    cache: authCache,
    upgradeHandoffEnabled: oneTapEnabled,
    balanceCircuitRedis,
  });
  app.route('/motion-api/account', accountRoutes);
  // Dual-mount global account endpoints at `/api/account/*` (keeping `/motion-api/account/*` for
  // backward compatibility) so global account routing is decoupled from `/motion-api/*` ahead of
  // future `openmotion-api` service extraction (OPEND-8266 architecture review 2/3).
  app.use('/api/account/*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/api/account/signup-offer') {
      await next();
      return;
    }
    return authWithWelcome(c, next);
  });
  app.route('/api/account', accountRoutes);

  const cloudBridgeEnabled = isCloudBridgeEnabled(config);

  const optionalGameAuth = (authenticate: typeof authMiddleware) => {
    const optionalAuth = optionalBrowserAuth(authenticate, c =>
      c.req.method === 'GET' ||
      c.req.method === 'HEAD' ||
      c.req.method === 'OPTIONS' ||
      (c.req.method === 'POST' && /^\/(?:motion-api|cloud-api)\/games\/(?:[^/]+\/play|random-trial)$/.test(c.req.path)),
    );
    return async (c: Context<AuthEnv>, next: () => Promise<void>) => {
      if (previewHostRequests.has(c.req.raw)) return next();
      return config.AUTH_MODE === 'oidc' ? optionalAuth(c, next) : authenticate(c, next);
    };
  };

  const modelPreview = modelPreviewTickets({
    auth: authMiddleware, appOrigin: appOriginUrl.origin, assets, storage,
    frameOrigin: cloudBridgeEnabled && config.objectStorageConfigured ? config.GAME_MODEL_PREVIEW_ORIGIN : undefined,
    excludedOrigins: modelPreviewExcludedOrigins(config),
    allow: owner => requestRateLimiter.allow('game-model-preview', owner, { perKeyLimit: 300, globalLimit: 1800 }),
    read: async (owner, file, limit) => (await loadCloudBridge(config, authStore, authCache)).readModelFile(owner, file, limit),
    cleanupFailed: () => logger.warn('Could not remove a staged model preview'),
  });
  app.route('/cloud-api/games', modelPreview);
  app.route('/motion-api/games', modelPreview);
  const gamesRouter = createGamesRouter({
    exportStorage: config.objectStorageConfigured ? storage : undefined,
    community: new GameCommunityService(db),
    interactions: gameInteractions,
    play: gamePlay,
    publication,
    search: gameSearch,
    requireAuth: authWithWelcome,
    optionalAuth: optionalGameAuth(authWithWelcome),
    isIsolatedPreviewRequest: (req) => previewHostRequests.has(req),
    // Non-isolated NOT_FOUND requests fall through to Cloud Bridge so workspace games whose files are on the
    // data disk (remixes and games created before Shelf) and trailers keep working. Games with a Shelf
    // project are found by the project source first (OPEND-6092).
    fallbackToNextOnNotFound: cloudBridgeEnabled,
    trustProxyHops: config.TRUST_PROXY_HOPS,
    checkGuestPlayRateLimit: actor => requestRateLimiter.allow('game-play', actor, { perKeyLimit: 60, globalLimit: 600 }),
    cloudTracking,
    logger,
  });
  // Mount under both `/motion-api/games` (current Studio calls) and `/cloud-api/games`
  // (platform-neutral prefix, OPEND-5964) before `CLOUD_BRIDGE_ROUTES` so play routes
  // stay stateless and cookie-isolated while unowned catalog/project routes fall through.
  const wechatRouter = wechatPublishRoutes(wechatPublish, authWithWelcome);
  app.route('/motion-api/publish/wechat', wechatRouter);
  app.route('/cloud-api/publish/wechat', wechatRouter);
  app.route(publishApprovalPath, publishApprovalRoutes(publishApprovals, authMiddleware, appOriginUrl.origin));
  const motionShareRouter = webPublicationRoutes(motionPublication, authWithWelcome, { approvals: publishApprovals, origin: appOriginUrl.origin, kind: 'motion' });
  app.route('/motion-api/web-publish/motion', motionShareRouter);
  app.route('/cloud-api/web-publish/motion', motionShareRouter);
  const designShareRouter = webPublicationRoutes(designPublication, authWithWelcome, { approvals: publishApprovals, origin: appOriginUrl.origin, kind: 'design' });
  app.route('/motion-api/web-publish/design', designShareRouter);
  app.route('/cloud-api/web-publish/design', designShareRouter);
  if (publication) {
    app.route('/motion-api/web-publish/game', webPublicationRoutes(publication, authWithWelcome, {
      approvals: publishApprovals,
      origin: appOriginUrl.origin,
      kind: 'game',
      resolveShareShellBaseUrl: (request) => resolveGameShareShellBaseUrl(config, request),
    }));
    app.route('/', gameShareShellRoutes({
      publication,
      config,
      resolveOptionalAuth: (request) => resolveOptionalTrackingAuth(authDeps, request),
      getTrackingConfig: () => cloudTracking.browserConfig(),
    }));
  }
  const handleGameVisibilityUpdate = async (c: Context<AuthEnv>) => {
    const auth = getAuthContext(c);
    if (!hasMinRole(auth, 'editor') || !isWorkspaceWritable(auth)) {
      return c.json({ code: 'FORBIDDEN', error: 'Editor access in a writable workspace is required.' }, 403);
    }
    if (!hasScope(auth, 'projects:write')) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: "Missing required scope 'projects:write'" }, 403);
    }
    if (!cloudGameRecords?.updateVisibility) {
      return c.json({ code: 'NOT_IMPLEMENTED', error: 'Game visibility is not supported on this storage backend.' }, 501);
    }
    const body = (await c.req.json().catch(() => null)) as { visibility?: unknown } | null;
    if (body?.visibility !== 'private' && body?.visibility !== 'team') {
      return c.json({ code: 'INVALID_ARGUMENT', error: "visibility must be 'private' or 'team'" }, 400);
    }
    const gameId = c.req.param('id')?.trim();
    if (!gameId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: 'gameId is required' }, 400);
    }
    try {
      const updated = await cloudGameRecords.updateVisibility(
        auth.workspaceId,
        auth.userId,
        gameId,
        body.visibility,
        {
          workspaceType: auth.workspaceType,
          // Aligned with Design (`computeProjectCapabilities`, OPEND-8266 review #04):
          // changing visibility is owner-only.
          canManageOthers: false,
        },
      );
      if (!updated) {
        return c.json({ code: 'GAME_NOT_FOUND', error: 'Game not found or you cannot change its visibility.' }, 404);
      }
      if (body.visibility === 'private') {
        await presence.clear({ workspaceId: auth.workspaceId, kind: 'game', projectId: gameId });
      }
      return c.json({ ok: true, game: updated }, 200);
    } catch (error) {
      if ((error as { status?: number })?.status === 400) {
        return c.json(
          { code: 'INVALID_ARGUMENT', error: error instanceof Error ? error.message : 'Invalid visibility' },
          400,
        );
      }
      throw error;
    }
  };
  app.patch('/motion-api/games/:id/visibility', authWithWelcome, handleGameVisibilityUpdate);
  app.patch('/cloud-api/games/:id/visibility', authWithWelcome, handleGameVisibilityUpdate);

  const handlePresenceHeartbeat = async (c: Context) => {
    const auth = getAuthContext(c);
    if (!hasScope(auth, 'projects:read')) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: "Missing required scope 'projects:read'" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      kind?: unknown;
      projectId?: unknown;
      filePath?: unknown;
    } | null;
    const kind = body?.kind;
    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
    if ((kind !== 'design' && kind !== 'motion' && kind !== 'game') || !projectId) {
      return c.json({ code: 'INVALID_ARGUMENT', error: "kind ('design'|'motion'|'game') and projectId are required." }, 400);
    }
    if (auth.workspaceType !== 'team') {
      return c.json({ viewers: [] }, 200);
    }
    if (kind === 'motion') {
      const project = await workspace.getProject(auth, projectId);
      if (project.visibility !== 'team') return c.json({ viewers: [] }, 200);
    } else if (kind === 'game') {
      if (!cloudGameRecords) return c.json({ viewers: [] }, 200);
      const game = await cloudGameRecords
        .forOwner({ workspaceId: auth.workspaceId, userId: auth.userId })
        .read(projectId);
      if (!game) return c.json({ code: 'NOT_FOUND', error: 'Game not found.' }, 404);
      if (game.visibility !== 'team') return c.json({ viewers: [] }, 200);
    } else if (kind === 'design') {
      if (!designStudioEnabled) return c.json({ viewers: [] }, 200);
      const bridge = await loadCloudBridge(config, authStore, authCache, db);
      const designSvc = (await bridge.designProjectsFor?.({
        workspaceId: auth.workspaceId,
        userId: auth.userId,
      })) as { get?: (id: string) => Promise<{ visibility?: string } | null> } | null;
      if (!designSvc?.get) return c.json({ viewers: [] }, 200);
      try {
        const project = await designSvc.get(projectId);
        if (!project) return c.json({ code: 'NOT_FOUND', error: 'Design project not found.' }, 404);
        if (project.visibility !== 'team') return c.json({ viewers: [] }, 200);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'NOT_FOUND') {
          return c.json({ code: 'NOT_FOUND', error: 'Design project not found.' }, 404);
        }
        throw error;
      }
    }
    const profile = await authStore.findUserById(auth.userId).catch(() => null);
    const displayName =
      profile?.displayName?.trim() ||
      auth.email?.split('@')[0]?.trim() ||
      '';
    const viewers = await presence.touch(
      { workspaceId: auth.workspaceId, kind: kind as PresenceProjectKind, projectId },
      {
        userId: auth.userId,
        displayName,
        avatarUrl: profile?.avatarUrl ?? null,
        role: auth.role,
        filePath: sanitizePresenceFilePath(body?.filePath),
      },
    );
    return c.json({ selfUserId: auth.userId, viewers }, 200);
  };
  app.post('/motion-api/presence/heartbeat', authWithWelcome, handlePresenceHeartbeat);
  app.post('/cloud-api/presence/heartbeat', authWithWelcome, handlePresenceHeartbeat);
  app.route('/motion-api/games', gamesRouter);
  app.route('/cloud-api/games', gamesRouter);
  channelsOdi.mountRoutes(app, authWithWelcome, deps.rateLimiter);

  // -------------------------------------------------------------------------
  // 7b. Conversations, games and Agent runtime directories (OPEND-5989)
  //     Authenticated requests go to `server.ts` through `gateway/cloud-bridge.ts`,
  //     with one data directory per workspace and user. Without a data disk they return 503.
  // -------------------------------------------------------------------------

  const publicOriginForBridge = appOriginUrl.origin;

  const toCloudBridge = async (c: Context<AuthEnv>) => {
    const bindings = c.env as Partial<HttpBindings> | undefined;
    if (!cloudBridgeEnabled || !bindings?.incoming || !bindings.outgoing) {
      return c.json({ code: 'CLOUD_BRIDGE_UNAVAILABLE', error: 'Games and conversations are not available on this server.' }, 503);
    }
    const { incoming, outgoing } = bindings;
    if (declareShell) stripBridgeDeclarations(outgoing);
    const auth = getAuthContext(c);
    const bridge = await loadCloudBridge(config, authStore, authCache);
    if (((auth.authMethod === 'pat' && config.PAT_AUTH_ENABLED) || auth.authMethod === 'dev_bypass') && publicOriginForBridge) {
      // Verified non-cookie bearer requests are immune to browser CSRF; normalize Origin and strip Sec-Fetch-Site
      // so headless API callers (including CLI/test tools sending custom headers) satisfy server.ts's cookie write guard.
      incoming.headers.origin = publicOriginForBridge;
      delete incoming.headers['sec-fetch-site'];
    }
    const sessionKey = auth.authMethod === 'session_cookie' ? c.get('sessionTokenHash') : undefined;
    const canUseBrowserPilot = canUseBrowserPilotSession(auth, sessionKey);
    const canUsePatPilot =
      config.PAT_AUTH_ENABLED
      && auth.authMethod === 'pat'
      && Boolean(auth.tokenId)
      && hasMinRole(auth, 'editor')
      && isWorkspaceWritable(auth)
      && hasScope(auth, 'projects:write')
      && hasScope(auth, 'mcp:tools');
    const session = config.OPENGAME_INTERNAL_API_TOKEN
      ? canUseBrowserPilot
        ? amrPilotSession(sessionKey!, authCache, authStore, {
            workspaceId: auth.workspaceId,
            externalWorkspaceId: auth.externalWorkspaceId,
          })
        : canUsePatPilot
          ? amrPilotPatSession(auth.tokenId!, authCache, authStore, bridgeAmrPilotAuth, { patAuthEnabled: config.PAT_AUTH_ENABLED })
          : undefined
      : undefined;
    // Forward Lens correlation response headers directly onto Node's ServerResponse because
    // `RESPONSE_ALREADY_SENT` bypasses Hono's response header emission.
    if (!outgoing.headersSent) {
      const propHeaders = lens.getPropagationHeaders();
      for (const headerName of ['traceparent', 'x-request-id'] as const) {
        const value = propHeaders[headerName];
        if (value && !outgoing.getHeader(headerName)) {
          outgoing.setHeader(headerName, value);
        }
      }
    }
    await lens.startSpan('cloud-bridge.handle', async (span) => {
      await bridge.handleRequest(
        mergedSiteBridgeRequest(config, c.req.raw, incoming),
        outgoing,
        { workspaceId: auth.workspaceId, userId: auth.userId },
        session,
        {
          accountId: auth.appUserId ?? auth.userId,
          externalWorkspaceId: auth.externalWorkspaceId ?? null,
          workspaceType: auth.workspaceType ?? 'personal',
          email: auth.email ?? null,
          traceId:
            c.req.header(V2_HEADER_NAMES.traceId) ??
            c.req.header('x-request-id') ??
            lens.getContext().traceId ??
            null,
          ...(c.get('isSynthetic') ? { isSynthetic: true } : {}),
        },
        // An OAuth agent token reads the workspace's Motion projects of its own person only (OPEND-6781).
        { oauthRestricted: auth.authMethod === 'oauth_bearer' },
      );
      const statusCode = outgoing.statusCode;
      if (typeof statusCode === 'number' && statusCode > 0) {
        span.setAttribute('http.response.status_code', statusCode);
        if (statusCode >= 500) {
          span.setStatus(2, `HTTP ${statusCode}`);
        }
      }
    });
    return RESPONSE_ALREADY_SENT;
  };
  const guardedCloudBridge = async (c: Context<AuthEnv>) => {
    const auth = getAuthContext(c);
    const write = isMutatingMethod(c.req.method);
    const requiredScope = write ? 'projects:write' : 'projects:read';
    if (write && (!hasMinRole(auth, 'editor') || !isWorkspaceWritable(auth))) {
      return c.json({ code: 'FORBIDDEN', error: 'Editor access in a writable workspace is required.' }, 403);
    }
    if (!hasScope(auth, requiredScope)) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: `Missing required scope: ${requiredScope}` }, 403);
    }
    return toCloudBridge(c);
  };
  const writeBridgeArtifact = async (c: Context<AuthEnv>) => {
    const auth = getAuthContext(c);
    if (!hasMinRole(auth, 'editor') || !isWorkspaceWritable(auth)) {
      throw new CloudError('FORBIDDEN', 'This workspace is read-only.', { status: 403, applied: false });
    }
    if (!hasScope(auth, 'projects:write')) {
      throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'projects:write'", {
        status: 403,
        applied: false,
        details: { requiredScope: 'projects:write' },
      });
    }
    return toCloudBridge(c);
  };
  const gallery = new Hono<AuthEnv>();
  if (cloudBridgeEnabled) {
    for (const route of ['/:id/trailer/video', '/:id/trailer/clips/:clip', '/:id/play/trailer/*']) {
      gallery.get(route, authMiddleware, requireScope('projects:read'), async c => {
        const { workspaceId, userId } = getAuthContext(c);
        const bridge = await loadCloudBridge(config, authStore, authCache);
        return bridge.serveTrailerMedia({ workspaceId, userId }, c.req.param('id')!, c.req.raw);
      });
    }
  }
  gallery.get('/:id/remix-state', authMiddleware, requireScope('projects:read'), toCloudBridge);
  gallery.post('/:id/remix-state', authMiddleware, writeBridgeArtifact);
  gallery.post('/random-trial', optionalGameAuth(authMiddleware), async (c, next) => {
    const auth = c.get('auth');
    if (auth && hasScope(auth, 'projects:read')) return toCloudBridge(c);
    return next();
  }, bodyLimit({ maxSize: 256 * 1024 }), async c => {
    const request = await c.req.json().catch(() => null);
    if (!isGameTrialRequest(request)) return c.json({ error: 'Invalid trial request' }, 400);
    c.header('Cache-Control', 'private, no-store');
    return c.json(await pickGameTrials(() => templateGames.catalog(), request));
  });
  const publicGames = new PublicGameCatalog(templateGames);
  gallery.get('/', optionalGameAuth(authMiddleware), async c => {
    const auth = c.get('auth');
    if (auth && hasScope(auth, 'projects:read')) return toCloudBridge(c);
    return publicGames.respond(c);
  });
  gallery.get('/:id/catalog-cover/:pin', async c => {
    if (!prismEnvActive) return c.notFound();
    const pin = c.req.param('pin').replace(/\.(?:webp|png|jpe?g|avif|gif)$/i, '');
    const cacheControl = 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400';
    if (isPrismGameObjectStoreEnabled()) {
      const resolved = await resolveCloudPrismCover(runtimeEnv.get('prismEnv')!, c.req.param('id'), pin);
      if (!resolved) return c.notFound();
      if ('redirectUrl' in resolved) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: resolved.redirectUrl,
            'Cache-Control': cacheControl,
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      const etag = `"${resolved.digest}"`;
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return new Response(null, {
          status: 304,
          headers: {
            ETag: etag,
            'Cache-Control': cacheControl,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      return new Response(new Uint8Array(resolved.data), {
        headers: {
          'Content-Type': resolved.mime,
          ETag: etag,
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const cover = await prismGameCover(runtimeEnv.get('prismEnv')!, cloudPrismGameCacheDir(), c.req.param('id'), pin);
    if (!cover) return c.notFound();
    const etag = `"${cover.digest}"`;
    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    return new Response(new Uint8Array(cover.data), {
      headers: {
        'Content-Type': cover.mime,
        ETag: etag,
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
  gallery.get('/cards', c => publicGames.cards(c));
  gallery.get('/:id/card', optionalGameAuth(authMiddleware), async c => {
    const auth = c.get('auth');
    if (auth && hasScope(auth, 'projects:read')) return toCloudBridge(c);
    c.header('Cache-Control', 'private, no-store');
    const pin = c.req.query('templatePublicationId');
    if (pin !== undefined && !isGamePublicationId(pin)) return c.json({ error: 'Invalid templatePublicationId' }, 400);
    const id = c.req.param('id') ?? '';
    const card = await templateGames.getCard(id, pin, undefined, c.req.query('details') === 'play') ?? (pin === undefined ? communityGames.find(game => game.id === id) : undefined);
    if (card) return c.json(card);
    if (auth && !hasScope(auth, 'projects:read')) {
      return c.json({ code: 'INSUFFICIENT_SCOPE', error: "Missing required scope 'projects:read'" }, 403);
    }
    return c.json({ error: 'Game not found' }, 404);
  });
  app.route('/cloud-api/games', gallery);
  app.route('/motion-api/games', gallery);
  const publicAgentRuntimes = async (c: Context<AuthEnv>) => {
    if (c.get('auth')) return guardedCloudBridge(c);
    c.header('Cache-Control', 'private, no-store');
    const origin = publicOriginForBridge ?? config.APP_PUBLIC_ORIGIN;
    const allowStaticFallback = !bridgeAmrPilotAuth && Boolean(process.env.PILOT_TICKET_FILE?.trim() || process.env.PILOT_TICKET?.trim());
    return c.json(await guestPilotDirectory(origin, allowStaticFallback));
  };
  app.get('/cloud-api/agent-runtimes', optionalGameAuth(authMiddleware), publicAgentRuntimes);
  app.get('/motion-api/agent-runtimes', optionalGameAuth(authMiddleware), publicAgentRuntimes);
  void warmCloudModels().catch(() => {});
  mountCloudBridgeRoutes(app, authMiddleware, guardedCloudBridge,
    cloudBridgeEnabled && config.objectStorageConfigured && deps.chatTickets ? {
      tickets: deps.chatTickets, origin: appOriginUrl.origin, storage,
      allow: owner => requestRateLimiter.allow('game-chat-upload', owner, { perKeyLimit: 120, globalLimit: 1200 }),
      save: async (owner, file, bytes) => (await loadCloudBridge(config, authStore, authCache)).saveChatUpload(owner, file, bytes),
      cleanupFailed: () => logger.warn('Could not remove staged chat upload'),
    } : undefined);

  const CATALOG_SEARCH_RATE_LIMIT_PER_MIN = 30;
  const CATALOG_SEARCH_GLOBAL_LIMIT_PER_MIN = 300;
  const CATALOG_SEARCH_MAX_CONCURRENT_PER_CLIENT = 2;
  const inFlightCatalogSearches = new Map<string, number>();
  const checkCatalogSearchRateLimit = (clientIp: string): Promise<boolean> =>
    requestRateLimiter.allow('model-catalog-search', clientIp, {
      perKeyLimit: CATALOG_SEARCH_RATE_LIMIT_PER_MIN,
      globalLimit: CATALOG_SEARCH_GLOBAL_LIMIT_PER_MIN,
    });

  const catalogCursorSecret = config.SESSION_SECRET?.trim() || config.DEV_PAT?.trim() || undefined;
  configureModelCatalogCursorSecret(catalogCursorSecret);

  for (const prefix of ['/cloud-api', '/motion-api']) {
    // Catalog reads use shared assets and do not need a workspace or the data disk.
    app.get(`${prefix}/model-catalog/search`, async c => {
      const clientIp = resolveTrustedClientIp(c, config.TRUST_PROXY_HOPS);
      if (!(await checkCatalogSearchRateLimit(clientIp))) {
        c.header('Retry-After', '60');
        return c.json({ error: 'Too many catalog searches, please retry shortly' }, 429);
      }
      const activeForClient = inFlightCatalogSearches.get(clientIp) ?? 0;
      if (activeForClient >= CATALOG_SEARCH_MAX_CONCURRENT_PER_CLIENT) {
        c.header('Retry-After', '5');
        return c.json({ error: 'Too many concurrent catalog searches from this client' }, 429);
      }
      inFlightCatalogSearches.set(clientIp, activeForClient + 1);
      const { q, dimension, cursor, locale } = c.req.query();
      c.header('Cache-Control', 'no-store');
      try {
        return c.json(await searchModels(q, dimension, cursor, locale, { cursorSecret: catalogCursorSecret }));
      } catch (error) {
        if (error instanceof ToolInputError) return c.json({ error: error.message }, 400);
        if (error instanceof CatalogUnavailableError) return c.json({ error: error.message }, 503);
        throw error;
      } finally {
        const remaining = (inFlightCatalogSearches.get(clientIp) ?? 1) - 1;
        if (remaining <= 0) inFlightCatalogSearches.delete(clientIp);
        else inFlightCatalogSearches.set(clientIp, remaining);
      }
    });
    app.get(`${prefix}/model-catalog/kit-preview/:category/:name`, async c => {
      const { category, name } = c.req.param();
      const png = name.endsWith('.png') && await readBuiltInKitPreview(category, name.slice(0, -4));
      if (!png) return c.json({ error: 'Unknown prop preview' }, 404);
      return new Response(new Uint8Array(png), { headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      } });
    });
    app.post(`${prefix}/model-catalog/import`, authMiddleware, requireScope('projects:write'), requireScope('assets:write'), writeBridgeArtifact);
    app.post(`${prefix}/model-catalog/open`, authMiddleware, requireScope('projects:write'), writeBridgeArtifact);
    app.post(`${prefix}/model-catalog/acquire`, authMiddleware, requireScope('projects:write'), requireScope('assets:write'), writeBridgeArtifact);
  }

  // -------------------------------------------------------------------------
  // 8. Explicit P2 Deferred Routes (`501 FEATURE_DEFERRED_P2`)
  //    Static read-only Brand Kit catalog JSON/SVG remains accessible with zero disk writes.
  // -------------------------------------------------------------------------

  const sendDeferredP2 = (feature: string) => (c: Context) => {
    return c.json(featureDeferredP2(feature).toJSON(), 501);
  };

  // Design project files are served only on the isolated preview origin, to the token's owner (OPEND-6489).
  app.on(['GET', 'HEAD'], '/motion-api/design/raw/:projectId/~t/:token/*', async (c, next) => {
    const owner = designPreviewOwners.get(c.req.raw);
    if (!owner) return next();
    const url = new URL(c.req.url);
    const match = DESIGN_PREVIEW_PATH_RE.exec(url.pathname)!;
    let filePath: string;
    try {
      filePath = decodeURIComponent(match[3]);
    } catch {
      return c.json({ code: 'NOT_FOUND', error: 'Design file not found.' }, 404);
    }
    try {
      const bridge = await loadCloudBridge(config, authStore, authCache);
      const { body, headers } = await bridge.previewDesignFile(owner, decodeURIComponent(match[1]), filePath, url.searchParams);
      const ranged = sliceBufferByRange(body, c.req.header('range'), headers);
      return new Response(c.req.method === 'HEAD' || !ranged.body ? null : new Uint8Array(ranged.body), { status: ranged.status, headers: ranged.headers });
    } catch (error) {
      const status = Number((error as { status?: unknown }).status);
      if (status >= 400 && status < 500) return c.json({ code: 'NOT_FOUND', error: 'Design file not found.' }, 404);
      // Storage that is unavailable for now, or an old version whose files are gone, keeps its own status.
      if (status === 501 || status === 503) return c.json({ code: status === 503 ? 'SERVICE_UNAVAILABLE' : 'UNSUPPORTED', error: (error as Error).message }, status);
      throw error;
    }
  });
  // Bundled read-only Design Studio templates, skills, and design systems (public like brand-kits/catalog
  // so both guests and sandboxed preview iframes without cookies can load thumbnails without 401/disk writes).
  app.on(['GET', 'HEAD', 'OPTIONS'], '/motion-api/design/catalog/*', async (c) => {
    const url = new URL(c.req.url);
    const sub = url.pathname.slice('/motion-api/design/'.length);
    const result = await serveDesignCatalog(c.req.method, sub, url.searchParams, {
      previewCacheControl: 'public, max-age=300',
    });
    if (!result) {
      return c.json({ error: { code: 'NOT_FOUND', message: `Unknown design catalog endpoint: ${url.pathname}` } }, 404);
    }
    return new Response(
      c.req.method === 'HEAD' || !result.body ? null : new Uint8Array(result.body),
      { status: result.status, headers: result.headers },
    );
  });

  // The design routes the cloud serves: projects, their files, versions, edits, asset imports, comments, exports and
  // export downloads. Comment preview images, verification and desktop-only actions stay deferred, and so does all of
  // Design Studio without its storage (OPEND-6489).
  const CLOUD_DESIGN_ROUTE_RE = /^\/motion-api\/design\/(?:catalog\/.+|projects|exports\/[^/]+|projects\/[^/]+(?:\/(?:state|visibility|duplicate|trash|restore|versions|versions\/[^/]+\/restore|files\/.+|write|import-asset|comments|comments\/[^/]+|export|exports\/[^/]+))?)$/;
  app.all('/motion-api/design', authMiddleware, sendDeferredP2('design_studio'));
  app.all('/motion-api/design/*', authMiddleware, async c => {
    if (!designStudioEnabled || !CLOUD_DESIGN_ROUTE_RE.test(c.req.path)) {
      return sendDeferredP2('design_studio')(c);
    }
    const res = await guardedCloudBridge(c);
    if (c.req.method === 'PATCH') {
      const visMatch = /^\/motion-api\/design\/projects\/([^/]+)\/visibility$/.exec(c.req.path);
      if (visMatch) {
        const auth = getAuthContext(c);
        await presence.clear({
          workspaceId: auth.workspaceId,
          kind: 'design',
          projectId: decodeURIComponent(visMatch[1]!),
        });
      }
    }
    return res;
  });
  registerScenarioBundleRoutes(app, authMiddleware, scenarioStores, storage, config.SESSION_SECRET);
  app.all('/motion-api/scenarios', authMiddleware, (c) => c.json({ error: 'NOT_FOUND' }, 404));
  app.all('/motion-api/scenarios/*', authMiddleware, (c) => c.json({ error: 'NOT_FOUND' }, 404));

  app.get('/motion-api/brand-kits/catalog', async (c) => {
    try {
      const brandCatalog = await readBrandCatalog();
      return c.json(brandCatalog, 200);
    } catch {
      return c.json({ schemaVersion: 1, repository: '', revision: '', entries: [] }, 200);
    }
  });

  app.get('/motion-api/brand-kits/catalog/assets/gsap.min.js', async (c) => {
    const bytes = await readGsapFile(runtimeRoot, 'gsap.min.js');
    if (!bytes) return c.notFound();
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/motion-api/brand-kits/catalog/:id/:asset', async (c) => {
    const id = c.req.param('id');
    const asset = c.req.param('asset');
    if (asset === 'import') {
      return c.json(featureDeferredP2('brand_kit_website_capture').toJSON(), 501);
    }
    try {
      const entry = await catalogEntry(id);
      if (asset === 'style-cover.svg' || asset === 'cover') {
        return new Response(catalogStyleCover(entry), {
          status: 200,
          headers: {
            'Content-Type': 'image/svg+xml',
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          },
        });
      }
      if (asset === 'poster.svg') {
        return new Response(catalogPoster(entry), {
          status: 200,
          headers: {
            'Content-Type': 'image/svg+xml',
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "sandbox; default-src 'none'",
          },
        });
      }
      if (asset === 'showcase') {
        const nonce = randomUUID().replace(/-/g, '');
        return new Response(catalogShowcase(entry, c.req.query('detail') === '1', nonce), {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`,
          },
        });
      }
      return c.notFound();
    } catch {
      return c.notFound();
    }
  });

  app.all('/motion-api/brand-kits', authMiddleware, sendDeferredP2('brand_kit_website_capture'));
  app.all('/motion-api/brand-kits/*', authMiddleware, sendDeferredP2('brand_kit_website_capture'));

  const handleTranscriptsRoute = sendDeferredP2('transcription');
  app.all('/motion-api/transcripts', authMiddleware, handleTranscriptsRoute);
  app.all('/motion-api/transcripts/*', authMiddleware, handleTranscriptsRoute);
  app.all('/motion-api/projects/:id/transcripts', authMiddleware, handleTranscriptsRoute);
  app.all('/motion-api/projects/:id/transcripts/*', authMiddleware, handleTranscriptsRoute);

  app.all('/motion-api/review-comments', authMiddleware, sendDeferredP2('review_comments'));
  app.all('/motion-api/review-comments/*', authMiddleware, sendDeferredP2('review_comments'));
  app.all('/motion-api/projects/:id/review-comments', authMiddleware, sendDeferredP2('review_comments'));
  app.all('/motion-api/projects/:id/review-comments/*', authMiddleware, sendDeferredP2('review_comments'));

  // -------------------------------------------------------------------------
  // 9. Diskless Studio Hono Router (`src/studio/index.ts`)
  //    Authenticated for tenant/project/render/font/event/env endpoints;
  //    `/api/runtime.js`, `/api/vendor/*`, `/__hyperframes_config` remain readable.
  // -------------------------------------------------------------------------

  // Bind both issuance paths to the gateway-validated parent, never a caller-supplied origin.
  const signStudioPreview = (request: Request, workspaceId: string, projectId: string, assetLease?: string) =>
    signPreviewToken({
      workspaceId, projectId, assetLease, ttlSec: config.PREVIEW_TOKEN_TTL_SEC,
      studioOrigin: resolveMergedSiteBase(config, request)?.origin,
    }, previewTokenSecret);
  app.use('/api/projects/*', authWithWelcome);
  if (previewHostIsolationEnabled && previewOriginUrl) {
    app.use('/api/projects/:id/*', async (c, next) => {
      if (previewHostRequests.has(c.req.raw) || (c.req.method !== 'GET' && c.req.method !== 'HEAD')) {
        return next();
      }

      // HTML/SVG and historical blobs remain readable for the editor. If a
      // browser navigates to raw file content, it gets an inert, opaque document.
      c.header('Content-Security-Policy', "sandbox; script-src 'none'; form-action 'none'");
      c.header('X-Content-Type-Options', 'nosniff');
      const source = new URL(c.req.url);
      const isPreviewDocument = /^\/api\/projects\/[^/]+\/preview(?:\/?|\/comp\/.*)$/.test(source.pathname);
      if (!isPreviewDocument || c.req.header('sec-fetch-mode') !== 'navigate') return next();

      // A preview iframe on a sibling host must never mint a token by framing
      // the main host with the user's same-site session cookie.
      const site = c.req.header('sec-fetch-site');
      if (site !== 'same-origin' && site !== 'none') {
        return c.json({ error: 'Open this preview from Studio.' }, 403);
      }
      const auth = getAuthContext(c);
      if (!hasScope(auth, 'projects:read')) return c.json({ error: 'Project read access required.' }, 403);
      const projectId = c.req.param('id');
      await workspace.getProject(auth, projectId, { allowTrashed: true });
      const signed = signStudioPreview(c.req.raw, auth.workspaceId, projectId);
      const target = new URL(source.pathname + source.search, previewOriginUrl.origin);
      target.searchParams.set(PREVIEW_TOKEN_QUERY_PARAM, signed.token);
      c.header('Cache-Control', 'no-store');
      c.header('Referrer-Policy', 'no-referrer');
      return c.redirect(target.href, 302);
    });
  }
  app.use('/api/render/*', authWithWelcome);
  app.use('/api/exports/*', authWithWelcome);
  app.route('/api', createExportRoutes({ exportService: exportsService, exportsOnly: true, isSynthetic: isTrustedSynthetic }));
  app.use('/api/media-jobs/*', authWithWelcome);
  app.use('/api/fonts/*', fontsAuthMiddleware);
  app.use('/api/events', authWithWelcome);
  app.use('/api/environment/ffmpeg', authMiddleware);
  app.use('/api/open-in-desktop', authMiddleware);
  app.use('/api/assets/global', authMiddleware);
  app.use('/api/registry/blocks', authMiddleware);

  // POST /api/projects/:id/preview-token — Mint short-lived project-scoped HS256 token on the main origin
  // so Studio / clients can open cookie-less isolated preview URLs on PREVIEW_PUBLIC_ORIGIN (c5).
  app.post('/api/projects/:id/preview-token', async (c) => {
    const auth = getAuthContext(c);
    if (!hasScope(auth, 'projects:read')) {
      throw new CloudError('INSUFFICIENT_SCOPE', 'Missing required scope: projects:read', {
        status: 403,
        applied: false,
      });
    }
    const projectId = c.req.param('id') ?? '';
    await workspace.getProject(auth, projectId, { allowTrashed: true });

    const body = await c.req.text();
    let requested: unknown;
    if (body) {
      try {
        requested = JSON.parse(body)?.assetLease;
      } catch {
        return c.json({ error: 'Invalid preview token request.' }, 400);
      }
    }
    let assetLease: string | undefined;
    if (requested === true || isAssetLease(requested)) {
      assetLease = await renewAssetLease(authCache, auth.workspaceId, projectId, requested, config.PREVIEW_TOKEN_TTL_SEC);
    } else if (requested !== undefined) {
      return c.json({ error: 'Invalid preview asset lease.' }, 400);
    }
    const signed = signStudioPreview(c.req.raw, auth.workspaceId, projectId, assetLease);
    const previewOrigin = previewOriginUrl ? previewOriginUrl.origin : null;
    const targetOrigin = previewOrigin ?? appOriginUrl.origin;
    const previewUrl = `${targetOrigin}/api/projects/${encodeURIComponent(projectId)}/preview?${PREVIEW_TOKEN_QUERY_PARAM}=${encodeURIComponent(signed.token)}`;

    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        token: signed.token,
        expiresAt: signed.expiresAt,
        ...(assetLease && { assetLease }),
        previewOrigin,
        previewUrl,
      },
      200,
    );
  });

  const detectedFontsDir =
    deps.fontsDir ?? (existsSync('/app/fonts') ? '/app/fonts' : undefined);

  const studioDeps: DisklessStudioDeps & { readonly previewOrigin: string | null } = {
    db,
    storage,
    hotTextCache: deps.hotTextCache,
    eventBus,
    queues,
    workspace,
    files,
    history,
    assetNames,
    workRounds,
    resolveActiveAgentTurn,
    cloudTracking,
    workUsableMilestones,
    fontsDir: detectedFontsDir,
    runtimeRoot,
    studioVersion: VERSION,
    previewOrigin: previewHostIsolationEnabled && previewOriginUrl ? previewOriginUrl.origin : null,
    studioOrigin: appOriginUrl.origin,
    isSynthetic: (c) => isTrustedSynthetic(c as unknown as Context<AuthEnv>),
    surface: stabilitySurface,
  };
  const studioApp = createDisklessStudioApp(studioDeps);
  app.route('/', studioApp);

  const isReservedApiPrefix = (pathname: string): boolean =>
    pathname === '/mcp' ||
    pathname.startsWith('/api/') ||
    pathname === '/api' ||
    pathname.startsWith('/motion-api/') ||
    pathname === '/motion-api' ||
    pathname.startsWith('/cloud-api/') ||
    pathname === '/cloud-api' ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/oauth/') ||
    pathname.startsWith('/internal/') ||
    pathname.startsWith('/.well-known/') ||
    pathname === '/__hyperframes_config';

  const loadRoutePreloadManifest = createRoutePreloadManifestLoader(readFile, path.join);
  registerPrismVisualRoute(app, config);

  app.get('*', async (c) => {
    const requestUrl = new URL(c.req.url);
    const pathname = requestUrl.pathname;
    if (isReservedApiPrefix(pathname)) {
      return c.json({ code: 'NOT_FOUND', error: `Route not found: ${pathname}` }, 404);
    }

    const headOnly = c.req.method === 'HEAD';
    const studioBuildDir = path.join(runtimeRoot, 'studio/build');

    // Attempt exact static file under studio/build first (e.g. /assets/*, /manifest.json).
    if (pathname !== '/' && pathname !== '/index.html' && path.extname(pathname)) {
      if (!allowSourcemaps && pathname.toLowerCase().endsWith('.map')) {
        return c.notFound();
      }
      const resolved = resolveSafeSubpath(studioBuildDir, pathname);
      if (resolved) {
        const asset = await readStaticResponse(resolved, {
          cacheControl: 'public, max-age=3600',
          headOnly,
        });
        if (asset) return asset;
      }
      return c.notFound();
    }

    const publicOrigin = studioDocumentOrigin(c, appOriginUrl, Boolean(config.STUDIO_CSP_ENFORCE_ORIGIN));
    if (!publicOrigin) return c.body(null, 403);
    const legacyHtmlRedirect = htmlCommunityEnabled ? resolveHtmlCommunityLegacyRedirect(pathname, requestUrl.search) : null;
    if (legacyHtmlRedirect) return c.redirect(legacyHtmlRedirect, 301);
    let notFoundRoute = isNotFoundSpaPath(pathname, requestUrl.search, '', htmlCommunityEnabled);

    const page = await preparePage(c);
    if (page.redirect) return page.redirect;

    // Unknown routes render the Studio error page with a real HTTP 404.
    try {
      const rawHtml = await readFile(path.join(studioBuildDir, 'index.html'), 'utf8');
      let localizedHtml = localizeStudioDocument(rawHtml, pathname, config.APP_PUBLIC_ORIGIN, c.req.header('accept-language'));
      let htmlRobotsHeaders: Record<string, string> = {};
      if (htmlCommunityEnabled) {
        const seo = await applyHtmlCommunitySeoToDocument({ service: htmlCommunityService, html: localizedHtml, pathname, appPublicOrigin: config.APP_PUBLIC_ORIGIN });
        if (seo instanceof Response) return page.finish(seo);
        localizedHtml = seo.html;
        if (seo.notFound) notFoundRoute = true;
        htmlRobotsHeaders = seo.robotsHeaders;
      }
      const renderedHtml = injectTrackingRuntimeConfigIntoHtml(
        injectRuntimeConfigIntoHtml(localizedHtml, browserObservabilityConfig),
        cloudTracking.browserConfig(),
      );
      const opendesignCloudPreload = designStudioEnabled && externalOpenDesignConfigured(config);
      const resolvedRoutePreloadKey = notFoundRoute
        ? null
        : routePreloadKeyForPath(pathname, requestUrl.searchParams, { opendesignCloud: opendesignCloudPreload });
      // Only a direct, explicit project open needs the editor inventory and root source.
      // The normal authenticated GETs consume these navigation-scoped browser preloads.
      const projectId = editorProjectIdFromPath(pathname) ?? requestUrl.searchParams.get('project');
      const sessionId = requestUrl.searchParams.get('session');
      const needsPreviewPreconnect = previewHostIsolationEnabled && previewOriginUrl
        && (resolvedRoutePreloadKey !== 'agent' || Boolean(projectId));
      const preconnectHints = [
        ...(renderedHtml.includes('rel="preconnect" href="https://r.open-design.ai"')
          ? []
          : ['<link rel="preconnect" href="https://r.open-design.ai" crossorigin>']),
        ...(needsPreviewPreconnect
          ? [
              // Non-CORS preconnect warms the navigation socket pool used by game/motion iframes;
              // the crossorigin hint warms the anonymous CORS socket pool for module/asset fetches.
              `<link rel="preconnect" href="${previewOriginUrl.origin}">`,
              `<link rel="preconnect" href="${previewOriginUrl.origin}" crossorigin>`,
            ]
          : []),
      ].join('');
      // Features this server turns on beyond the compiled cloud defaults (shared/cloud-features.ts).
      const enabledCloudFeatures = computeEnabledCloudFeatures(config, { designStudioEnabled });
      const cloudFeaturesMeta = cloudBridgeEnabled
        ? `<meta name="cloud-features" content="${enabledCloudFeatures}">` : '';
      const htmlSeoMeta = htmlCommunityEnabled && config.HTML_COMMUNITY_SEO_LLM_ENABLED
        ? '<meta name="html-community-seo" content="enabled">' : '';
      const previewOriginMeta = previewHostIsolationEnabled && previewOriginUrl
        ? `<meta name="openmotion-preview-origin" content="${previewOriginUrl.origin}">` : '';
      // Validate the browser session before advertising guest probes or private editor preloads.
      const { cookies: browserCookies, hasSession: hasValidBrowserSession, cloudAuthState } = page;
      const embeddedAuth = Boolean(embeddedAuthConfigured(config) && authDeps.cache?.getdel && authDeps.amrIdentity);
      const guestProbe = oneTapEnabled && cloudAuthState === 'guest' && !notFoundRoute && !previewHostRequests.has(c.req.raw)
        ? oneTapGuestProbeMeta(config) : '';
      const popupOrigin = notFoundRoute || previewHostRequests.has(c.req.raw) ? null : hostedPopupOrigin(config, publicOrigin, requestUrl);
      const authMeta = `<meta name="openmotion-auth" content="${cloudAuthState}" data-one-tap="${oneTapEnabled ? '1' : '0'}" data-embedded-auth="${embeddedAuth ? '1' : '0'}"${guestProbe}${hostedPopupMeta(config, popupOrigin)}${mergedSiteAmrSignoutMeta(config, c.req.raw)}>`;
      const projectHints = (cloudAuthState === 'session' || cloudAuthState === 'dev') && isEditorSpaPath(pathname, requestUrl.search) && isUuid(projectId)
        && (!sessionId || isUuid(sessionId)) && requestUrl.searchParams.get('templates') !== '1'
        ? `<link rel="preload" as="fetch" crossorigin data-editor-bootstrap href="/api/projects/${projectId}?view=editor" fetchpriority="high"><link rel="preload" as="fetch" crossorigin data-editor-bootstrap href="${projectSourceReadUrl(projectId, 'index.html')}">`
        : '';
      const routePreloadManifest = notFoundRoute ? null : await loadRoutePreloadManifest(studioBuildDir);
      const routePreloadHints = renderRoutePreloadHints(
        routePreloadManifest, resolvedRoutePreloadKey,
        renderedHtml, { acceptLanguage: c.req.header('accept-language'), pathname: notFoundRoute ? undefined : pathname, query: notFoundRoute ? undefined : requestUrl.searchParams, opendesignCloud: opendesignCloudPreload },
      );
      const productScript = runtimeProductTag(runtimeProductId);
      const studioHtml = renderedHtml.replace('</head>',
        `${productScript}${preconnectHints}${routePreloadHints}${projectHints}<meta name="openmotion-runtime" content="cloud-diskless" data-editor-open="1" data-file-source="query"${htmlCommunityEnabled ? '' : ' data-html-community-disabled="1"'}${motionLane ? ' data-motion-lane="1"' : ''}${config.APP_GAME_SHELL_ENABLED ? ' data-game-shell="1"' : ''}>${authMeta}${cloudFeaturesMeta}${htmlSeoMeta}${previewOriginMeta}</head>`);
      const legacyDocument = config.APP_MERGED_SITE_PASSTHROUGH && publicOrigin === appOriginUrl.origin;
      const document = legacyDocument ? studioHtml : injectServerProductLibraryMeta(studioHtml, config);
      const bytes = Buffer.from(injectRuntimeCountry(renderMergedSiteDocument(document, config, c.req.raw), detectRequestCountry(c.req.raw)), 'utf8');
      const allowSameOriginEmbed = !notFoundRoute && requestUrl.searchParams.get('embed') === '1';
      const documentSecurityHeaders = documentPolicy(publicOrigin, allowSameOriginEmbed, Boolean(popupOrigin));
      const { payload: htmlPayload, encoding: activeHtmlEncoding, etag } = await encodeHtmlResponsePayload(
        bytes,
        c.req.header('accept-encoding'),
        { publicOrigin, embeddedAuth, documentSecurityHeaders },
      );
      const originAgentClusterHeaders: Record<string, string> = previewHostIsolationEnabled
        ? { 'Origin-Agent-Cluster': '?1' } : {};
      const clearProbe = headOnly || hasValidBrowserSession === undefined
        ? undefined : htmlProbe(c, config, authCache, cloudTracking, browserCookies, hasValidBrowserSession);
      const htmlCacheHeaders = {
        ...(clearProbe ? { 'Set-Cookie': clearProbe } : {}),
        'Cache-Control': config.AUTH_MODE === 'oidc' ? 'private, no-cache' : 'no-cache',
        Vary: page.vary,
      };
      if (!notFoundRoute && matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return page.finish(new Response(null, {
          status: 304,
          headers: {
            ...documentSecurityHeaders,
            ETag: etag,
            ...htmlCacheHeaders,
            'X-Content-Type-Options': 'nosniff',
            ...originAgentClusterHeaders,
          },
        }));
      }
      const response = page.finish(new Response(headOnly ? null : new Uint8Array(htmlPayload), {
        status: notFoundRoute ? 404 : 200,
        headers: {
          ...documentSecurityHeaders,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': String(htmlPayload.byteLength),
          ...(activeHtmlEncoding !== 'identity' ? { 'Content-Encoding': activeHtmlEncoding } : {}),
          ...htmlCacheHeaders,
          ...(notFoundRoute ? { 'Cache-Control': 'no-store' } : { ETag: etag }),
          'X-Content-Type-Options': 'nosniff',
          ...htmlRobotsHeaders,
          ...originAgentClusterHeaders,
        },
      }));
      if (!headOnly && !previewHostRequests.has(c.req.raw)) declareShell?.(requestUrl, response);
      return response;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    if (notFoundRoute) {
      return page.finish(new Response('Page not found.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }));
    }

    return page.finish(new Response('OpenMotion Studio has not been built yet. Run npm run build:studio.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }));
  });

  return {
    app,
    services,
    cloudTracking,
    cloudTrackingHooks: activeCloudBridgeTrackingHooks,
    lens,
    sentryWebEnabled: Boolean(browserObservabilityConfig),
    serverOptions: apiHttpServerOptions(isGame),
    unregisterShelfBridge,
    stopWorkflowAppRunner: workflowAppsRuntime.stopRunner,
  };
}

// Production / Dev Runtime Server Bootstrap & Graceful Shutdown

export interface StartApiServerOptions {
  readonly createReviewerPreviewUrl?: CreateReviewerPreviewUrl;
  readonly config?: AppConfig;
  readonly logger?: Logger;
  readonly lens?: NodeLensClient;
  readonly installSignals?: boolean;
  readonly httpDrainTimeoutMs?: number;
  readonly onShutdownComplete?: (clean: boolean) => void;
}

export async function startApiServer(options: StartApiServerOptions = {}): Promise<ApiServerHandle> {
  runProjectLint.warm();
  const config = options.config ?? getConfig();
  let resolvedLogger: Logger | undefined = options.logger;
  const lens =
    options.lens ??
    createCloudNodeLens({
      role: 'api',
      config,
      version: VERSION,
      getLogger: () => resolvedLogger,
    });
  const logger =
    options.logger ??
    createLogger({
      level: config.LOG_LEVEL,
      bindings: { service: 'api', role: config.WORKER_ROLE },
      contextProvider: lensLogContextProvider(lens),
    });
  resolvedLogger = logger;

  const shutdown = new ShutdownCoordinator({ logger, timeoutMs: 30_000 });

  const dbHandle: DbHandle = createDbHandle({
    connectionString: config.DATABASE_URL,
    max: config.PG_POOL_MAX,
    statementTimeoutMs: config.PG_STATEMENT_TIMEOUT_MS,
  });
  shutdown.register('postgres', () => dbHandle.close());

  const storage = new StorageService({
    textRevisionDb: dbHandle.db,
    bucket: config.S3_BUCKET,
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    defaultPresignPutTtlSec: config.S3_PRESIGN_PUT_TTL_SEC,
    defaultPresignGetTtlSec: config.S3_PRESIGN_GET_TTL_SEC,
    publicOrigin: config.APP_PUBLIC_ORIGIN,
  });
  shutdown.register('storage', () => {
    storage.close();
  });

  const gameReplayStore = config.gameTestVerifier ? await connectReplayStore(config.REDIS_URL) : undefined;
  if (gameReplayStore) shutdown.register('game-replay', async () => { gameReplayStore.disconnect(); });
  const redisCmd: Redis = createRedisClient(config.REDIS_URL, 'command');
  shutdown.register('redis-cmd', async () => {
    await redisCmd.quit();
  });

  const redisCache: Redis =
    config.REDIS_CACHE_URL && config.REDIS_CACHE_URL !== config.REDIS_URL
      ? createRedisClient(config.REDIS_CACHE_URL, 'command')
      : redisCmd;
  if (redisCache !== redisCmd) {
    shutdown.register('redis-cache', async () => {
      await redisCache.quit();
    });
  }

  const eventBus = new RedisEventBus(config.REDIS_URL);
  shutdown.register('redis-event-bus', () => eventBus.close());

  const queues = new QueueService(config.REDIS_URL, {
    getTraceCarrier: () => lens.exportContext(),
  });
  shutdown.register('bullmq-queues', () => queues.close());

  const hotTextCache = new HotTextCache(redisCache, config.REDIS_CACHE_TTL_SEC);
  const catalogFilmstripBakeState = new RedisCatalogFilmstripBakeState(redisCmd);
  // Replicas keep separate Prism caches; share how to restore a publication pinned by a peer.
  setPrismPublicationIndex(new RedisPrismPublicationIndex(redisCmd));
  if (config.objectStorageConfigured) {
    // Serve Prism game templates directly from S3 CAS + CDN with zero local container disk writes.
    setPrismGameObjectStore(createStoragePrismGameObjectStore(storage));
  }
  // Share weighted 3D generation budget reservations across all cloud replicas and rolling restarts (OPEND-6572).
  set3dSpendBudgetStore(new RedisSpend3dBudgetStore(redisCmd, { dataDir: cloudDataRoot(config) }));
  setMediaBalanceCircuitRedis(redisCmd);
  const rateLimiter = new RateLimiter(redisCmd);
  const authStore = createPgAuthStore(dbHandle.db);
  const authCache = createRedisAuthCache(redisCmd);
  const mcpSessionStore = new RedisMcpSessionStore(redisCmd);
  const pilotSkillBundleStore = await startPilotSkillBundleRuntime({ redis: redisCmd, shutdown, logger });

  // Load the cloud bridge before serving so a wrong deployment mode or working directory stops startup.
  if (isCloudBridgeEnabled(config)) {
    await loadCloudBridge(config, authStore, authCache, dbHandle.db, { redis: redisCmd, eventBus, rateLimiter });
    logger.info('Cloud bridge enabled', { dataDir: cloudDataRoot(config) });
  }

  // Cleanup outlives rollback. Only scoped and drain mount the handler, and only scoped issues jobs.
  const broker = createTrailerBroker(pgTrailerJournal(dbHandle.db), storage, {
    lifetimeMs: 30 * 60_000, drainMs: 120_000,
  });
  startTrailerCleanup(broker, shutdown);
  // Keep preview font downloads off the pod's size-limited temporary directory when a data directory
  // exists, bound that cache, and publish scratch disk usage so /tmp cannot fill up and evict the pod.
  const fontCache = relocateFontCacheToDataDir(config.APP_DATA_DIR);
  const scratchDisk = startScratchDiskMonitor({
    logger,
    fontCacheDir: fontCache.dir,
    fontCacheMaxBytes: fontCache.maxBytes,
  });
  shutdown.register('scratch-disk-monitor', () => scratchDisk.stop());
  const trailerRuntime = config.TRAILER_RECORDING_MODE === 'scoped' || config.TRAILER_RECORDING_MODE === 'drain'
    ? createTrailerDispatch(broker, queues, eventBus, redisCmd)
    : undefined;
  const mcpRecovery = mcpRecoveryReporterFromConfig(config, { redis: redisCmd, eventBus, logger });
  const presence = createPresenceService(redisCmd);
  shutdown.register('presence', () => presence.close());
  const stopMcpRecoveryOutbox = mcpRecovery
    ? await mcpRecovery.startOutboxDrainer({ eventBus })
    : undefined;
  const { app, services, cloudTracking, sentryWebEnabled, serverOptions, unregisterShelfBridge, stopWorkflowAppRunner } = createApiApp({
    trailerRuntime,
    config,
    db: dbHandle.db,
    startWorkflowAppRunner: true,
    gameReplayStore,
    balanceCircuitRedis: redisCmd,
    mcpRecovery,
    presence,
    starsCache: redisStarsCache(redisCache, operation => logger.warn('GitHub stars cache unavailable', { operation })),
    chatTickets: redisCmd,
    storage,
    queues,
    eventBus,
    hotTextCache,
    catalogFilmstripBakeState,
    rateLimiter,
    authStore,
    authCache,
    channelRedis: redisCmd,
    seoRedis: redisCmd,
    mcpSessionStore,
    pilotSkillBundleStore,
    publishApprovalStore: new RedisPublishApprovalStore(redisCmd),
    logger,
    lens,
    checkDbHealth: () => dbHandle.checkHealth(),
    checkRedisHealth: async () =>
      observeDependencyOp('redis', 'ping', async () => (await redisCmd.ping()) === 'PONG'),
    isShuttingDown: () => shutdown.isShuttingDown(),
  });
  shutdown.register('node-lens', async () => {
    unregisterShelfBridge();
    await lens.shutdown(3000);
  });
  shutdown.register('channels-odi', () => services.closeChannelsOdi());
  shutdown.register('cloud-tracking', () => cloudTracking.shutdown({ timeoutMs: 3000 }));
  if (mcpRecovery) {
    shutdown.register('mcp-recovery-reporter', async () => {
      await stopMcpRecoveryOutbox?.();
      await mcpRecovery.drain(3000);
    });
  }
  shutdown.register('workflow-app-runner', () => stopWorkflowAppRunner());
  const stopReviewSync = startReviewSync(config, dbHandle.db, logger,
    options.createReviewerPreviewUrl ?? services.createReviewerPreviewUrl);
  if (stopReviewSync) shutdown.register('html-review-sync', stopReviewSync);

  // In AUTH_MODE=dev, eagerly provision the dev tenant & welcome project (non-fatal if catalog isn't synced yet).
  if (config.AUTH_MODE === 'dev') {
    try {
      const provisionDev = createDevTenantProvisioner(authStore, config);
      const devAuth = await provisionDev();
      await services.welcomeBootstrap.ensureWelcomeProject(devAuth).catch((error) => {
        logger.warn('Startup dev welcome bootstrap skipped', { error });
      });
    } catch (error) {
      logger.warn('Startup dev tenant pre-provisioning skipped', { error });
    }
  }

  const server = await new Promise<ServerType>((resolve, reject) => {
    let resolved = false;
    const instance = serve(
      {
        fetch: app.fetch,
        hostname: config.BIND_HOST,
        port: config.PORT,
        serverOptions,
      },
      () => {
        resolved = true;
        resolve(instance);
      },
    );
    instance.once('error', (error) => {
      if (!resolved) reject(error);
    });
  });
  registerHttpShutdown(
    shutdown,
    () => closeHttpServerWithDrain(server, { activeDrainTimeoutMs: options.httpDrainTimeoutMs, logger }),
    isCloudBridgeEnabled(config) ? () => loadCloudBridge(config, authStore) : undefined,
  );
  retireDrainingSockets(server, shutdown);

  // Periodic cleanup of anonymous DCR OAuth clients that never exchanged a token (spec §6.6).
  if (config.AUTH_MODE === 'oidc' && config.MCP_OAUTH_MODE === 'proxy') {
    const DCR_CLEANUP_INTERVAL_MS = 60 * 60_000;
    const DCR_UNUSED_MAX_AGE_MS = 24 * 60 * 60_000;
    const runCleanup = async () => {
      try {
        const deleted = await authStore.cleanupUnusedOAuthClients(new Date(Date.now() - DCR_UNUSED_MAX_AGE_MS));
        if (deleted > 0) {
          logger.info('Swept unused anonymous DCR OAuth clients', { deleted });
        }
      } catch (error) {
        logger.warn('Unused DCR OAuth client sweep failed', { error });
      }
    };
    const cleanupTimer = setInterval(() => {
      void runCleanup();
    }, DCR_CLEANUP_INTERVAL_MS);
    cleanupTimer.unref();
    shutdown.register('oauth-dcr-cleanup', () => {
      clearInterval(cleanupTimer);
    });
  }

  if (options.installSignals !== false) {
    shutdown.installSignalHandlers(options.onShutdownComplete);
  }

  const corsAllowedOrigins = resolveApiCorsAllowedOrigins(config);

  logger.info('OpenMotion cloud API server listening', {
    host: config.BIND_HOST,
    port: config.PORT,
    publicOrigin: config.APP_PUBLIC_ORIGIN,
    previewOrigin: config.PREVIEW_PUBLIC_ORIGIN ?? null,
    corsAllowedOrigins,
    historyCoalesceWindowMs: config.HISTORY_COALESCE_WINDOW_MS,
    s3PresignCacheWindowSec: config.S3_PRESIGN_CACHE_WINDOW_SEC,
    authMode: config.AUTH_MODE,
    modelGatewayMode: config.MODEL_GATEWAY_MODE,
    sentryWebEnabled,
    tracertEnabled: cloudTracking.isTracertEnabled(),
    version: VERSION,
    designSystemFiles: publicDesignFiles.length,
  });

  return {
    app,
    services,
    server,
    shutdown,
    port: config.PORT,
    host: config.BIND_HOST,
    close: (reason = 'manual') => shutdown.shutdown(reason),
  };
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectEntry()) {
  startApiServer({ installSignals: true }).catch((error) => {
    const logger = createLogger({ level: 'error', bindings: { service: 'api-entrypoint' } });
    logger.error('Fatal API server startup failure', { error });
    process.exit(1);
  });
}
