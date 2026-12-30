import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { TracertNode } from '@powerformer/lens/plugins/tracert/node';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { forwardCloudBridgeExportFinished } from '../../src/services/cloud-bridge-tracking-hooks.ts';
import {
  CLOUD_V2_CLIENT_EVENTS,
  clampClientOccurredAt,
  createCloudTracking,
  isCloudBrowserEventAllowed,
  resolveCloudTrackingAppCommit,
} from '../../src/cloud-tracking.ts';
import { WorkUsableMilestoneService } from '../../src/services/work-usable-milestones.ts';
import {
  COLD_ARCHIVE_TTL_DAYS,
  LocalFsColdArchiveBackend,
  StoragePortColdArchiveBackend,
  TurnColdArchiveService,
  redactColdArchiveText,
} from '../../src/services/turn-cold-archive.ts';
import {
  enrichTurnArchiveRecordsForLabeling,
  runOfflineTurnLabelingBatch,
  selectTurnForLabeling,
} from '../../src/services/turn-labeler.ts';
import type { TurnColdArchiveRecord } from '../../src/services/turn-cold-archive.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import {
  trackingTurnRuns,
  trackingWorks,
  workFeedback,
  workUsableMilestones,
} from '../../src/db/schema/tracking-v2.ts';
import { projects } from '../../src/db/schema/projects.ts';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  DEFAULT_JOB_LOST_LOOKBACK_MS,
  DEFAULT_RECONCILE_BATCH_LIMIT,
  DEFAULT_TURN_RUNS_RETENTION_MS,
  reconcileLostCloudTasks,
  resolveTurnLostTimeoutMs,
} from '../../src/services/tracking-reconciliation.ts';
import { jobs } from '../../src/db/schema/jobs.ts';
import { gameWebPublications } from '../../src/db/schema/game-publications.ts';
import { wechatPublishStates } from '../../src/db/schema/wechat-publish.ts';
import { workspaces } from '../../src/db/schema/auth.ts';
import { createCatalogRoutes } from '../../src/routes/catalog.ts';
import { createProjectsRouter } from '../../src/routes/projects.ts';
import { createSessionsRouter } from '../../src/routes/sessions.ts';
import { createArchivesRouter } from '../../src/routes/archives.ts';
import { ExportService } from '../../src/services/export-service.ts';
import { classifyMediaGenerationFailure, processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { verifyOAuthAccessToken } from '../../src/auth/oauth21.ts';
import { createExternalGameTool } from '../../src/services/external-game-projects.ts';
import { resolveAuthClientAppRaw } from '../../src/contracts/auth.ts';
import type {
  CloudBridgeGenerationFinishedEvent,
  CloudTrackingBridgeActor,
} from '../../shared/cloud-tracking-bridge.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createLogger } from '../../src/infra/logger.ts';
import {
  DEFAULT_DIMENSION_EXPORT_LIMIT,
  exportInternalPrincipalsDimension,
  exportSharesDimension,
  exportWorksDimension,
} from '../../src/services/tracking-dimensions.ts';
import { metricsRegistry, resetMetricsForTests } from '../../src/observability/metrics.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { gameFileRoutes, mapGameChannelExportFormat, publicPreviewRoutes } from '../../src/routes/games/publication.ts';
import { GameWebPublishService } from '../../src/services/game-web-publish.ts';
import { DesignWebPublishService } from '../../src/services/design-web-publish.ts';
import { MotionWebPublishService } from '../../src/services/motion-web-publish.ts';
import { MotionShareStorage } from '../../src/services/motion-share-storage.ts';
import type { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import type { GamePublication, GamePublicationStore } from '../../src/services/game-publication-store.ts';
import type { GameProjectReadPort } from '../../src/services/game-ports.ts';
import {
  createApiApp,
  createMcpDomainPorts,
  resolveCloudTrackingActorForOwner,
  resolveExternalMcpUtm,
  type ApiEventBusPort,
  type ApiQueuesPort,
} from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  AmrIdentityClient,
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  createBrowserSession,
  oneTapChallengeCookieName,
} from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import type { Database } from '../../src/db/client.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import {
  InternalPrincipalsMatcher,
  deterministicV2EventId,
  exportV2SchemaSnapshot,
} from '../../tracking/v2/index.ts';
import { detectBreakingSchemaChanges } from '../../scripts/check-tracking-v2.ts';
import { McpToolDispatcher } from '../../src/mcp/tool-dispatcher.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import { PublishApprovals, LocalPublishApprovalStore } from '../../shared/publish-approval.ts';
import {
  appendLocalAgentUtm,
  canonicalV2TurnId,
  didPlaytestClientsPass,
  normalizeToolName,
  resolveCanonicalFeedbackTurnId,
  resolveLocalAgentUtmCampaign,
  sanitizeSearchQuery,
  sanitizeV2CapabilityId,
  sanitizeV2EntityId,
  sanitizeV2ShortText,
  validateV2Event,
} from '../../tracking/v2/contract.ts';

interface CapturedPosthogEvent {
  event: string;
  uuid: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

async function requestOneTapChallenge(app: Pick<Hono, 'request'>, origin: string) {
  const response = await app.request('/auth/one-tap/challenge', {
    method: 'POST',
    headers: { Origin: origin },
  });
  assert.equal(response.status, 200);
  const { challengeId } = (await response.json()) as { challengeId: string };
  const cookieName = oneTapChallengeCookieName(challengeId);
  const challengeCookie = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.split(';')[0];
  assert.ok(challengeCookie, 'One Tap challenge must issue a browser binding cookie');
  return { challengeId, challengeCookie };
}

function createPosthogCapture() {
  const events: CapturedPosthogEvent[] = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: CapturedPosthogEvent[] };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, fetchFn };
}

const TEST_RUN_ID = '44444444-4444-4444-8444-444444444444';

function baseTestEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    APP_TRACKING_ENABLED: '1',
    APP_POSTHOG_TOKEN: 'phc_test_v2_token',
    APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    APP_TRACKING_ENV: 'test',
    APP_TRACKING_TEST_RUN_ID: TEST_RUN_ID,
    ...overrides,
  };
}

describe('OpenDesign Tracking v2 — Environment Leak Gates & Config Safety', () => {
  it('fails closed in NODE_ENV=production when both APP_TRACKING_ENV and APP_PUBLIC_ORIGIN are missing, and defaults off in local dev', () => {
    const prodMissing = createCloudTracking('1.0.0', {
      NODE_ENV: 'production',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_prod_key',
    });
    assert.equal(prodMissing.isEnabled(), false);

    // Secondary vars alone (without APP_PUBLIC_ORIGIN or APP_TRACKING_ENV) must not silently promote to production.
    const secondaryOnly = createCloudTracking('1.0.0', {
      NODE_ENV: 'production',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_prod_key',
      SENTRY_ENVIRONMENT: 'production',
      PRISM_CONTENT_ENV: 'prod',
    });
    assert.equal(secondaryOnly.isEnabled(), false);

    const localDefault = createCloudTracking('1.0.0', {
      NODE_ENV: 'development',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_dev_key',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });
    assert.equal(localDefault.isEnabled(), false);
  });

  it('infers tracking env from APP_PUBLIC_ORIGIN in NODE_ENV=production when APP_TRACKING_ENV is unset', () => {
    const baseProdContainer: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_prod_valid_key',
      APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    };

    // 1. Production HTTPS origin in default allowlist -> production (consistent across api / worker-media / worker-render)
    const prodOriginWarnings: string[] = [];
    const fromProdOrigin = createCloudTracking(
      '1.0.0',
      {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      },
      { onInferredTestOrigin: (hostname) => prodOriginWarnings.push(hostname) },
    );
    assert.equal(fromProdOrigin.isEnabled(), true);
    assert.equal(fromProdOrigin.env(), 'production');
    assert.deepEqual(prodOriginWarnings, []);

    // 2. Unrecognized HTTPS test/lane origin -> test (never production) and warns operators,
    //    even if SENTRY_ENVIRONMENT is left at production.
    const testOriginWarnings: string[] = [];
    const fromTestOrigin = createCloudTracking(
      '1.0.0',
      {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: 'https://test.opengame.example.test',
        SENTRY_ENVIRONMENT: 'production',
      },
      { onInferredTestOrigin: (hostname) => testOriginWarnings.push(hostname) },
    );
    assert.equal(fromTestOrigin.isEnabled(), true);
    assert.equal(fromTestOrigin.env(), 'test');
    assert.deepEqual(testOriginWarnings, ['test.opengame.example.test']);

    // 3. The same unrecognized origin warns loudly through console.warn when no callback is supplied.
    const defaultWarnMessages: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      defaultWarnMessages.push(args.map((arg) => String(arg)).join(' '));
    };
    try {
      const inferredWithDefaultWarning = createCloudTracking('1.0.0', {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: 'https://test.opengame.example.test',
      });
      assert.equal(inferredWithDefaultWarning.env(), 'test');
    } finally {
      console.warn = originalWarn;
    }
    assert.equal(defaultWarnMessages.length, 1);
    assert.match(defaultWarnMessages[0] ?? '', /APP_TRACKING_PROD_HOSTS/);

    // 4. Insecure HTTP origin fails closed (an operator must opt in explicitly).
    const fromInsecureHttpProdOrigin = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'http://apps.open-design.ai',
    });
    assert.equal(fromInsecureHttpProdOrigin.isEnabled(), false);

    // 5. Loopback origin fails closed, closing the docker-compose http://127.0.0.1:4173 default.
    for (const loopbackOrigin of ['http://127.0.0.1:4173', 'http://localhost:4173', 'http://[::1]:4173']) {
      const fromLoopback = createCloudTracking('1.0.0', {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: loopbackOrigin,
      });
      assert.equal(fromLoopback.isEnabled(), false, loopbackOrigin);
    }

    // 6. RFC 2606 placeholder origins fail closed, closing the k8s configmap https://motion.example.com default.
    for (const placeholderOrigin of [
      'https://motion.example.com',
      'https://app.example.org',
      'https://preview.openmotion.example.net',
    ]) {
      const fromPlaceholder = createCloudTracking('1.0.0', {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: placeholderOrigin,
      });
      assert.equal(fromPlaceholder.isEnabled(), false, placeholderOrigin);
    }

    // 7. Custom prod host allowlist allows self-hosted HTTPS production origin, including a
    //    placeholder-shaped host that the operator explicitly recognizes.
    for (const allowlistedOrigin of ['https://studio.custom-domain.example', 'https://motion.example.com']) {
      const fromCustomProdHost = createCloudTracking('1.0.0', {
        ...baseProdContainer,
        APP_PUBLIC_ORIGIN: allowlistedOrigin,
        APP_TRACKING_PROD_HOSTS: new URL(allowlistedOrigin).hostname,
      });
      assert.equal(fromCustomProdHost.isEnabled(), true, allowlistedOrigin);
      assert.equal(fromCustomProdHost.env(), 'production', allowlistedOrigin);
    }

    // 8. Malformed APP_PUBLIC_ORIGIN fails closed
    const fromMalformedOrigin = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'not-a-valid-url',
    });
    assert.equal(fromMalformedOrigin.isEnabled(), false);

    // 9. Key isolation still fires on inferred production/test env when PostHog is active
    const inferredKeyMismatch = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      APP_POSTHOG_TOKEN: 'phc_nonprod_key',
      APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
      APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
    });
    assert.equal(inferredKeyMismatch.isEnabled(), false);

    // 10. Explicit APP_TRACKING_ENV still overrides inferred origin
    const explicitOverride = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
      APP_TRACKING_ENV: 'test',
    });
    assert.equal(explicitOverride.isEnabled(), true);
    assert.equal(explicitOverride.env(), 'test');
  });

  it('honors an explicit APP_TRACKING_ENV on origins that fail closed when inferred', () => {
    const baseProdContainer: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_prod_valid_key',
      APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    };

    const optedInDevelopment = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173',
      APP_TRACKING_ENV: 'development',
    });
    assert.equal(optedInDevelopment.isEnabled(), true);
    assert.equal(optedInDevelopment.env(), 'development');

    const optedInTestOnPlaceholder = createCloudTracking('1.0.0', {
      ...baseProdContainer,
      APP_PUBLIC_ORIGIN: 'https://motion.example.com',
      APP_TRACKING_ENV: 'test',
    });
    assert.equal(optedInTestOnPlaceholder.isEnabled(), true);
    assert.equal(optedInTestOnPlaceholder.env(), 'test');
  });

  it('alerts and disables on unregistered APP_TRACKING_ENV (e.g. staging)', () => {
    const alerts: string[] = [];
    const handle = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_TRACKING_ENV: 'staging' }),
      { onUnregisteredEnv: (raw) => alerts.push(raw) },
    );
    assert.equal(handle.isEnabled(), false);
    assert.deepEqual(alerts, ['staging']);
  });

  it('rejects prod/non-prod API key mismatch and malformed APP_POSTHOG_HOST', () => {
    const mismatched = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'production',
        APP_TRACKING_PROD_API_KEY: 'same_key',
        APP_TRACKING_NONPROD_API_KEY: 'same_key',
      }),
    );
    assert.equal(mismatched.isEnabled(), false);

    // Active API key must match environment (prod cannot use non-prod key, non-prod cannot use prod key)
    const prodUsingNonProdKey = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'production',
        APP_POSTHOG_TOKEN: 'phc_nonprod_key',
        APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
        APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
      }),
    );
    assert.equal(prodUsingNonProdKey.isEnabled(), false);

    const testUsingProdKey = createCloudTracking(
      '1.0.0',
      baseTestEnv({
        APP_TRACKING_ENV: 'test',
        APP_POSTHOG_TOKEN: 'phc_prod_key',
        APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
        APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
      }),
    );
    assert.equal(testUsingProdKey.isEnabled(), false);

    const badHost = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_POSTHOG_HOST: 'http://evil.example.com/ingest' }),
    );
    assert.equal(badHost.isEnabled(), false);
  });

  it('enforces production hostname allowlist and aggregates unknown hosts in daily summary', async () => {
    const capture = createPosthogCapture();
    const handle = createCloudTracking(
      '1.2.3',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_valid_key',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
        APP_COMMIT: 'abcdef1',
      },
      {
        posthogFetch: capture.fetchFn,
        prodHostAllowlist: ['app.open-design.ai', 'open-design.ai'],
      },
    );
    assert.equal(handle.isEnabled(), true);
    assert.equal(handle.env(), 'production');

    const deviceId = randomUUID();
    const visitId = randomUUID();
    const packet = {
      event_name: 'page_viewed',
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      visit_id: visitId,
      properties: { page: 'explore' },
    };

    // Unlisted preview/rogue host must be dropped in production
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'pr-123.preview.vercel.app', userAgent: 'Mozilla/5.0' },
      ),
      0,
    );
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'pr-123.preview.vercel.app', userAgent: 'Mozilla/5.0' },
      ),
      0,
    );

    // Allowlisted production host succeeds and NEVER carries test_run_id
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [packet] },
        { host: 'app.open-design.ai', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      1,
    );

    const summary = handle.flushUnknownHostSummary();
    assert.equal(summary.hosts['pr-123.preview.vercel.app'], 2);
    assert.equal(Object.values(summary.hosts).reduce((a, b) => a + b, 0), 2);

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.env, 'production');
    assert.equal(capture.events[0]!.properties.test_run_id, undefined);
    assert.equal(capture.events[0]!.properties.app_commit, 'abcdef1');
  });

  it('allows apps.open-design.ai by default in production hostname allowlist', async () => {
    const capture = createPosthogCapture();
    const handle = createCloudTracking(
      '1.2.3',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_valid_key',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
        APP_COMMIT: 'abcdef1',
      },
      { posthogFetch: capture.fetchFn },
    );

    const deviceId = randomUUID();
    const visitId = randomUUID();
    const makePacket = () => ({
      event_name: 'page_viewed',
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      visit_id: visitId,
      properties: { page: 'explore' },
    });

    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [makePacket()] },
        { origin: 'https://apps.open-design.ai', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      1,
    );
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: [makePacket()] },
        { origin: 'https://test.open-design.ai', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      0,
    );

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
  });

  it('exposes protocol: v2 in browserConfig and rejects all legacy v1 event names in cloud allowlist', () => {
    const handle = createCloudTracking('2.0.0', baseTestEnv());
    const cfg = handle.browserConfig();
    assert.equal(cfg.protocol, 'v2');
    assert.equal(cfg.env, 'test');
    assert.equal(cfg.testRunId, TEST_RUN_ID);
    assert.equal(cfg.surface, 'cloud_web');

    assert.deepEqual(
      [...CLOUD_V2_CLIENT_EVENTS].sort(),
      ['element_clicked', 'element_viewed', 'page_viewed', 'search_finished', 'work_load_finished'],
    );
    assert.equal(isCloudBrowserEventAllowed({ event_name: 'page_viewed' }), true);
    assert.equal(isCloudBrowserEventAllowed({ event: 'page_view' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'ui_click' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'onetap_prompt_attempt' }), false);
    assert.equal(isCloudBrowserEventAllowed({ event: 'web_sign_in_result' }), false);
  });

  it('rejects legacy v1 api/account_sign_in_result/ui_click packets via browser batch under pure v2 direct replacement', async () => {
    const capture = createPosthogCapture();
    const tracker = createCloudTracking(
      '1.6.0',
      baseTestEnv({
        APP_PRODUCT: 'opengame',
      }),
      {
        posthogFetch: capture.fetchFn,
        serviceEntrypoint: 'api',
      },
    );

    assert.equal(
      tracker.acceptBrowserBatch({
        events: [
          {
            event_id: randomUUID(),
            event_name: 'ui_click',
            entrypoint: 'api',
            occurred_at: new Date().toISOString(),
            properties: { page_name: 'home', area: 'workspace', element: 'new_creation' },
          },
          {
            event_id: randomUUID(),
            event_name: 'account_sign_in_result',
            entrypoint: 'api',
            occurred_at: new Date().toISOString(),
            properties: {
              attempt_id: randomUUID(),
              outcome: 'success',
              connector_version: 'web-oidc',
              resumed: false,
              duration_ms: 1,
            },
          },
        ],
      }),
      0,
    );

    await tracker.flush({ timeoutMs: 2000 });
    await tracker.shutdown({ timeoutMs: 1000 });
    assert.equal(capture.events.length, 0);
  });
});

describe('OpenDesign Tracking v2 — Client Batch Ingestion, Privacy & Enrichment', () => {
  it('accepts all 5 v2 client events with common envelope, bot/geo/internal enrichment, and PII query redaction', async () => {
    const capture = createPosthogCapture();
    const internalMatcher = new InternalPrincipalsMatcher([
      { principalType: 'email_domain', principalId: 'powerformer.com' },
      { principalType: 'account', principalId: 'acct_staff_1' },
    ]);
    const handle = createCloudTracking('2.1.0', baseTestEnv(), {
      posthogFetch: capture.fetchFn,
      internalPrincipals: internalMatcher,
    });

    const deviceId = randomUUID();
    const visitId = randomUUID();
    const searchId = randomUUID();
    const loadId = randomUUID();

    const accepted = handle.acceptBrowserBatch(
      {
        device_id: deviceId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            studio: 'game',
            work_type: 'game',
            visit_id: visitId,
            locale: 'zh-CN',
            timezone: 'Asia/Shanghai',
            utc_offset_minutes: 480,
            properties: { page: 'explore', scene: 'gallery', referrer_kind: 'x', utm_source: 'launch', load_ms: 420 },
          },
          {
            event_name: 'element_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              page: 'explore',
              area: 'onetap_prompt',
              element: 'prompt',
              hook_id: 'onetap_prompt',
              entry_id: 'entry_1',
            },
          },
          {
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              page: 'explore',
              area: 'onetap_prompt',
              element: 'dismiss',
              option_value: 'close_button',
              hook_id: 'onetap_prompt',
              entry_id: 'entry_1',
            },
          },
          {
            event_name: 'search_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            properties: {
              search_id: searchId,
              search_scope: 'work',
              query_text: `reach alice@example.com at https://evil.test/x ${['sk', 'live', '1234567890123456'].join('_')}`,
              result_count: 5,
              duration_ms: 88,
            },
          },
          {
            event_name: 'work_load_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visitId,
            trace_id: loadId,
            studio: 'game',
            work_type: 'game',
            properties: {
              load_id: loadId,
              work_id: 'work_game_1',
              load_scene: 'share_page',
              share_id: 'share_slug_1',
              is_owner_view: false,
              outcome: 'success',
              duration_ms: 910,
            },
          },
        ],
      },
      {
        accountId: 'acct_staff_1',
        externalWorkspaceId: 'ws_ext_team_9',
        workspaceType: 'team',
        email: 'dev@powerformer.com',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        headers: { 'cf-ipcountry': 'US', 'cf-region-code': 'CA' },
        host: 'app.open-design.ai',
      },
    );

    assert.equal(accepted, 5);
    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 5);

    const byName = new Map(capture.events.map((e) => [e.event, e]));
    const pv = byName.get('page_viewed')!.properties;
    assert.equal(pv.product, 'opendesign');
    assert.equal(pv.schema_version, 2);
    assert.equal(pv.emitter, 'client');
    assert.equal(pv.env, 'test');
    assert.equal(pv.test_run_id, TEST_RUN_ID);
    assert.equal(pv.account_id, 'acct_staff_1');
    assert.equal(pv.workspace_id, 'ws_ext_team_9');
    assert.equal(pv.workspace_type, 'team');
    assert.equal(pv.distinct_id, 'acct_staff_1');
    assert.equal(pv.is_internal, true);
    assert.equal(pv.is_bot, false);
    assert.equal(pv.country, 'US');
    assert.equal(pv.region, 'CA');
    assert.equal(pv.device_type, 'desktop');
    assert.equal(pv.os, 'macos');
    assert.equal(pv.browser, 'chrome');
    assert.equal(pv.$insert_id, byName.get('page_viewed')!.uuid);
    assert.equal(pv.$geoip_disable, true);

    const search = byName.get('search_finished')!.properties;
    assert.equal(typeof search.query_text, 'string');
    assert.doesNotMatch(String(search.query_text), /alice@example\.com|https:\/\/evil\.test|sk_live_/);
  });

  it('rejects legacy events, privacy violations, spoofed identity keys, DNT, and work_load_finished outcome=lost', async () => {
    const capture = createPosthogCapture();
    const drops: string[] = [];
    const handle = createCloudTracking('2.1.0', baseTestEnv(), {
      posthogFetch: capture.fetchFn,
      onDroppedEvent: (reason) => drops.push(reason),
    });

    const deviceId = randomUUID();
    const visitId = randomUUID();

    // DNT drops entire batch
    assert.equal(
      handle.acceptBrowserBatch(
        {
          device_id: deviceId,
          events: [{ event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home' } }],
        },
        { doNotTrack: true },
      ),
      0,
    );

    // Malicious/invalid/legacy packets all rejected fail-closed
    const badBatch = [
      { event: 'ui_click', visit_id: visitId, properties: { page_name: 'studio', area: 'header', element: 'x' } },
      { event_name: 'page_viewed', visit_id: visitId, prompt: 'user secret', properties: { page: 'home' } },
      { event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home', email: 'a@b.com' } },
      { event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home', unknown_extra: 'x' } },
      { event_name: 'page_viewed', visit_id: visitId, app_user_id: 'usr_victim', properties: { page: 'home' } },
      { event_name: 'page_viewed', visit_id: visitId, account_id: 'usr_victim', properties: { page: 'home' } },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'gallery',
          is_owner_view: false,
          outcome: 'success',
          duration_ms: 100,
        }, // Missing required trace_id
      },
      {
        event_name: 'page_viewed',
        visit_id: visitId,
        page: 'home',
        sneaky_flat_extra: 'should_fail_closed',
      },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        trace_id: randomUUID(),
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'gallery',
          is_owner_view: false,
          outcome: 'lost',
          duration_ms: 100,
        },
      },
      {
        event_name: 'work_load_finished',
        visit_id: visitId,
        trace_id: randomUUID(),
        properties: {
          load_id: randomUUID(),
          work_id: 'work_1',
          load_scene: 'share_page',
          // Missing share_id & is_owner_view
          outcome: 'success',
          duration_ms: 100,
        },
      },
    ];

    assert.equal(handle.acceptBrowserBatch({ device_id: deviceId, events: badBatch }), 0);

    // Crawler UA sets is_bot=true cleanly
    assert.equal(
      handle.acceptBrowserBatch(
        {
          device_id: deviceId,
          events: [{ event_name: 'page_viewed', visit_id: visitId, properties: { page: 'home' } }],
        },
        { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      ),
      1,
    );

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.is_bot, true);
    assert.ok(drops.includes('non_v2_client_event'));
    assert.ok(drops.includes('forbidden_property_key'));
    assert.ok(drops.includes('client_spoofed_identity_key'));
  });
});

describe('OpenDesign Tracking v2 — All 8 Server Events, Strict Nulls, Arrays & Dedup', () => {
  it('emits all 8 OpenDesign server v2 events with strict null client fields, preserved array<enum>, and deterministic dedup', async () => {
    const capture = createPosthogCapture();
    const handle = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });

    const actor = {
      accountId: 'acct_creator_1',
      workspaceId: 'ws_ext_personal_1',
      workspaceType: 'personal' as const,
      studio: 'game' as const,
      workType: 'game' as const,
      surface: 'cloud_web' as const,
    };

    const workId = 'work_01';
    const chatId = 'chat_01';
    const turnId = 'turn_01';
    const toolCallId = 'tc_01';
    const genId = 'gen_01';
    const exportId = 'exp_01';
    const shareId = 'share_01';
    const subId = 'sub_01';

    assert.equal(
      handle.trackWorkCreated(actor, { work_id: workId, create_mode: 'brief', caller: 'user', chat_id: chatId }),
      true,
    );
    // Duplicate work_created with same work_id deduplicates
    assert.equal(
      handle.trackWorkCreated(actor, { work_id: workId, create_mode: 'brief', caller: 'user', chat_id: chatId }),
      false,
    );

    assert.equal(
      handle.trackWorkUsableReached(actor, {
        work_id: workId,
        usable_seq: 1,
        since_created_ms: 12_500,
        verification: 'playtest_passed',
        has_manual_edit: false,
        chat_id: chatId,
        turn_id: turnId,
      }),
      true,
    );

    assert.equal(
      handle.trackTurnFinished(actor, {
        turn_id: turnId,
        chat_id: chatId,
        work_id: workId,
        turn_index: 1,
        is_work_usable_before_turn: false,
        outcome: 'success',
        duration_ms: 4200,
        first_output_ms: 650,
        is_work_modified: true,
        is_usable_after_turn: true,
        tool_call_count: 2,
        tool_failure_count: 0,
        tool_sequence: ['opendesign_init', 'playtest_verify'],
        attachment_count: 2,
        attachment_kinds: ['file', 'runtime_errors'],
        model_id: 'claude-sonnet-4-5',
        input_tokens: 1500,
        output_tokens: 800,
        cached_input_tokens: 400,
        is_context_compacted: false,
      }),
      true,
    );

    assert.equal(
      handle.trackToolCallFinished(
        { ...actor, surface: 'external_mcp' },
        {
          tool_call_id: toolCallId,
          tool_name: 'opendesign_verify',
          caller: 'external_client',
          client_app: 'cursor',
          work_id: workId,
          outcome: 'success',
          duration_ms: 320,
          is_internal_probe: false,
        },
      ),
      true,
    );

    assert.equal(
      handle.trackGenerationFinished(actor, {
        generation_id: genId,
        modality: 'image',
        model_id: 'seedream-5.5',
        model_provider: 'seedream',
        billing_route: 'platform',
        caller: 'own_agent',
        work_id: workId,
        chat_id: chatId,
        turn_id: turnId,
        outcome: 'success',
        duration_ms: 2100,
        queue_ms: 180,
        attempt_no: 1,
      }),
      true,
    );

    assert.equal(
      handle.trackExportFinished(
        { ...actor, studio: 'motion', workType: 'motion' },
        {
          export_id: exportId,
          work_id: workId,
          format: 'mp4',
          caller: 'user',
          outcome: 'success',
          duration_ms: 8800,
          attempt_no: 1,
          has_manual_edit: true,
        },
      ),
      true,
    );

    assert.equal(
      handle.trackShareCreated(actor, {
        share_id: shareId,
        work_id: workId,
        share_target: 'cloud_link',
        caller: 'user',
        is_regenerated: false,
      }),
      true,
    );

    assert.equal(
      handle.trackFeedbackSubmitted(actor, {
        submission_id: subId,
        feedback_id: 'fb_01',
        feedback_scene: 'turn',
        action: 'rate',
        rating: 'negative',
        reason_tags: ['game_controls_broken', 'incomplete_result'],
        has_note: true,
        work_id: workId,
        chat_id: chatId,
        turn_id: turnId,
      }),
      true,
    );

    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 8);

    const byName = new Map(capture.events.map((e) => [e.event, e]));
    for (const evt of capture.events) {
      assert.equal(evt.properties.product, 'opendesign');
      assert.equal(evt.properties.schema_version, 2);
      assert.equal(evt.properties.emitter, 'server');
      assert.equal(evt.properties.is_bot, false);
      assert.equal(evt.properties.device_id, null);
      assert.equal(evt.properties.visit_id, null);
      assert.equal(evt.properties.country, null);
      assert.equal(evt.properties.region, null);
      assert.equal(evt.properties.device_type, null);
      assert.equal(evt.properties.$insert_id, evt.uuid);
      assert.equal(evt.properties.$geoip_disable, true);
    }

    assert.equal(byName.get('work_created')!.uuid, deterministicV2EventId('work_created', workId));
    assert.deepEqual(byName.get('turn_finished')!.properties.tool_sequence, ['opendesign_init', 'playtest_verify']);
    assert.deepEqual(byName.get('turn_finished')!.properties.attachment_kinds, ['file', 'runtime_errors']);
    assert.deepEqual(byName.get('feedback_submitted')!.properties.reason_tags, [
      'game_controls_broken',
      'incomplete_result',
    ]);
    assert.equal(byName.get('feedback_submitted')!.properties.note, undefined);
  });
});

describe('OpenDesign Tracking v2 — Milestones, P1 Cold Archive, Offline Labeling & CI Schema Lock', () => {
  it('WorkUsableMilestoneService sequences usable_seq monotonically, deduplicates retries, and tracks manual edits', async () => {
    const svc = new WorkUsableMilestoneService(null);
    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    await svc.recordWorkCreated({
      workId: 'work_m1',
      workType: 'motion',
      studio: 'motion',
      authorAccountId: 'acct_1',
      workspaceId: 'ws_1',
      createMode: 'brief',
      createdAt,
    });

    const first = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_1',
      verification: 'export_completed',
      now: new Date('2026-12-01T10:01:00.000Z'),
    });
    assert.equal(first.inserted, true);
    assert.equal(first.usableSeq, 1);
    assert.equal(first.sinceCreatedMs, 60_000);
    assert.equal(await svc.isWorkUsable('work_m1'), true);

    // Retry with same dedupKey does NOT increment usableSeq
    const dup = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_1',
      verification: 'export_completed',
      now: new Date('2026-12-01T10:01:30.000Z'),
    });
    assert.equal(dup.inserted, false);
    assert.equal(dup.usableSeq, 1);

    await svc.markManualEdit('work_m1');

    const second = await svc.recordUsableReached({
      workId: 'work_m1',
      workType: 'motion',
      dedupKey: 'export:exp_2',
      verification: 'export_completed',
      hasManualEdit: true,
      now: new Date('2026-12-01T10:05:00.000Z'),
    });
    assert.equal(second.inserted, true);
    assert.equal(second.usableSeq, 2);
  });

  it('P1 reconcileLostCloudTasks reconciles stale turns, generations, and exports idempotently', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const now = new Date('2026-12-08T12:00:00.000Z');
    const startedAt = new Date('2026-12-08T09:00:00.000Z');

    const staleTurnRow = {
      turnId: 'turn_stuck_1',
      chatId: 'chat_stuck_1',
      workId: 'work_stuck_1',
      accountId: 'acct_stuck_1',
      workspaceId: 'ws_ext_stuck_1',
      workspaceType: 'personal',
      studio: 'game',
      workType: 'game',
      turnIndex: 2,
      isWorkUsableBeforeTurn: false,
      modelId: 'claude-sonnet-4-5',
      attachmentCount: 0,
      attachmentKindsJson: null,
      startedAt,
      state: 'running',
    };
    const staleGenRow = {
      id: 'gen_stuck_1',
      workspaceId: 'local_ws_1',
      projectId: 'work_stuck_1',
      type: 'media_generate',
      status: 'running',
      createdAt: startedAt,
      startedAt,
      inputPayload: {
        modality: 'image',
        model: 'seedream-5.5',
        modelProvider: 'seedream',
        billingRoute: 'platform',
        caller: 'user',
        userId: 'acct_stuck_1',
        externalWorkspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        attemptNo: 1,
      },
    };
    const staleExpRow = {
      id: 'exp_stuck_1',
      workspaceId: 'local_ws_1',
      projectId: 'work_stuck_2',
      type: 'export_render',
      status: 'running',
      createdAt: startedAt,
      startedAt,
      inputPayload: {
        format: 'mp4',
        caller: 'user',
        userId: 'acct_stuck_1',
        externalWorkspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        attemptNo: 1,
      },
    };

    let turnSettled = false;
    let prunedOnce = false;
    const updatedTables: unknown[] = [];
    const capturedUpdateWhereSql: Array<{ sql: string; params: unknown[] }> = [];
    const capturedSelectQueries: Array<{ table: unknown; sql: string; params: unknown[]; limit?: number }> = [];
    const capturedDeleteWhereSql: Array<{ sql: string; params: unknown[] }> = [];
    const pgDialect = new PgDialect();
    const fakeDb = {
      update(table: unknown) {
        updatedTables.push(table);
        return {
          set() {
            return {
              where(expr: SQL) {
                capturedUpdateWhereSql.push(pgDialect.sqlToQuery(expr));
                return {
                  async returning() {
                    if (table === trackingTurnRuns) {
                      if (turnSettled) return [];
                      turnSettled = true;
                      return [staleTurnRow];
                    }
                    return [];
                  },
                };
              },
            };
          },
        };
      },
      delete() {
        return {
          where(expr: SQL) {
            capturedDeleteWhereSql.push(pgDialect.sqlToQuery(expr));
            return {
              async returning() {
                if (prunedOnce) return [];
                prunedOnce = true;
                return [{ turnId: 'turn_expired_1' }, { turnId: 'turn_expired_2' }];
              },
            };
          },
        };
      },
      select() {
        return {
          from(table: unknown) {
            return {
              where(expr: SQL) {
                const query = pgDialect.sqlToQuery(expr);
                const entry: { table: unknown; sql: string; params: unknown[]; limit?: number } = {
                  table,
                  sql: query.sql,
                  params: query.params,
                };
                capturedSelectQueries.push(entry);
                const resolveRows = () => {
                  if (table === trackingTurnRuns) {
                    if (query.sql.includes('"status" = $1')) {
                      return turnSettled ? [] : [{ turnId: staleTurnRow.turnId }];
                    }
                    return prunedOnce ? [] : [{ turnId: 'turn_expired_1' }, { turnId: 'turn_expired_2' }];
                  }
                  if (table === jobs) {
                    if (query.params.includes('media_generate')) return [staleGenRow];
                    if (query.params.includes('export_render')) return [staleExpRow];
                    return [];
                  }
                  if (table === workspaces) {
                    return [{ id: 'local_ws_1', externalWorkspaceId: 'ws_ext_stuck_1', workspaceType: 'personal' }];
                  }
                  return [];
                };
                return Object.assign(Promise.resolve(resolveRows()), {
                  limit(n: number) {
                    entry.limit = n;
                    return Promise.resolve(resolveRows());
                  },
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    // Verify cutoff scales strictly above configured PILOT_TURN_TIMEOUT_MINUTES (up to 24h).
    assert.equal(resolveTurnLostTimeoutMs(60), 90 * 60_000);
    assert.equal(resolveTurnLostTimeoutMs(24 * 60), (24 * 60 + 15) * 60_000);

    const configuredTurnTimeoutMs = resolveTurnLostTimeoutMs(24 * 60);
    const firstPass = await reconcileLostCloudTasks({
      db: fakeDb,
      cloudTracking: tracking,
      turnLostTimeoutMs: configuredTurnTimeoutMs,
      now,
    });
    assert.deepEqual(firstPass, { turnsLost: 1, generationsLost: 1, exportsLost: 1, turnsPruned: 2 });

    // Telemetry reconciliation must NEVER mutate business jobs.state.
    assert.deepEqual(updatedTables, [trackingTurnRuns]);

    // Verify media & export scans are read-only bounded SELECTs with 24h lookback and LIMIT 500.
    const jobSelects = capturedSelectQueries.filter((q) => q.table === jobs);
    assert.equal(jobSelects.length, 2);
    const expectedLookbackIso = new Date(now.getTime() - DEFAULT_JOB_LOST_LOOKBACK_MS).toISOString();
    for (const q of jobSelects) {
      assert.equal(q.limit, DEFAULT_RECONCILE_BATCH_LIMIT);
      assert.match(q.sql, /"updated_at" < \$/i);
      assert.match(q.sql, /"updated_at" >= \$/i);
      assert.ok(
        q.params.some((p) => (p instanceof Date ? p.toISOString() : String(p)) === expectedLookbackIso),
        'job lost scan must bind the 24h lookback floor',
      );
    }

    // Verify workspaces lookup is batched into a single IN query (no N+1).
    const workspaceSelects = capturedSelectQueries.filter((q) => q.table === workspaces);
    assert.equal(workspaceSelects.length, 1);

    // Verify 30-day retention pruning is bounded by LIMIT 500 and targets only terminal settled/lost rows older than TTL.
    const turnSelects = capturedSelectQueries.filter((q) => q.table === trackingTurnRuns);
    assert.equal(turnSelects.length, 2);
    assert.equal(turnSelects[0]!.limit, DEFAULT_RECONCILE_BATCH_LIMIT);
    assert.equal(turnSelects[1]!.limit, DEFAULT_RECONCILE_BATCH_LIMIT);
    const deleteWhere = capturedDeleteWhereSql[0]!;
    assert.match(deleteWhere.sql, /"turn_id" in \(/i);
    assert.match(deleteWhere.sql, /"status" in \(/i);
    assert.match(deleteWhere.sql, /"settled_at" < \$/i);
    const expectedRetentionIso = new Date(now.getTime() - DEFAULT_TURN_RUNS_RETENTION_MS).toISOString();
    assert.ok(
      deleteWhere.params.some((p) => (p instanceof Date ? p.toISOString() : String(p)) === expectedRetentionIso),
      'turn run retention DELETE must bind the 30-day settled_at cutoff',
    );

    // Verify the generated WHERE SQL enforces heartbeat_at cutoff AND skips live agent_turns leases.
    const turnWhere = capturedUpdateWhereSql[0]!;
    assert.match(turnWhere.sql, /"turn_id" in \(/i);
    assert.match(turnWhere.sql, /"status" = \$/i);
    assert.match(turnWhere.sql, /"heartbeat_at" < \$/i);
    assert.match(turnWhere.sql, /NOT EXISTS\s*\(/i);
    assert.match(turnWhere.sql, /FROM agent_turns AS at/i);
    assert.match(turnWhere.sql, /at\.chat_id = tracking_turn_runs\.chat_id/i);
    assert.match(turnWhere.sql, /at\.holder IS NOT NULL/i);
    const expectedTurnCutoffIso = new Date(now.getTime() - configuredTurnTimeoutMs).toISOString();
    assert.ok(
      turnWhere.params.some((p) => (p instanceof Date ? p.toISOString() : String(p)) === expectedTurnCutoffIso),
      'turn reconciliation WHERE clause must bind the configured turnLostTimeoutMs cutoff',
    );

    // Second pass after rows transitioned (jobs still present in read-only SELECT) -> 0 additional emissions via deterministic lost event_id dedup!
    const secondPass = await reconcileLostCloudTasks({
      db: fakeDb,
      cloudTracking: tracking,
      turnLostTimeoutMs: configuredTurnTimeoutMs,
      now,
    });
    assert.deepEqual(secondPass, { turnsLost: 0, generationsLost: 0, exportsLost: 0, turnsPruned: 0 });
    assert.deepEqual(updatedTables, [trackingTurnRuns]);

    // Verify env-backed internal_principals dimension export (no DB table required).
    const principalsRows = exportInternalPrincipalsDimension(
      {
        APP_TRACKING_INTERNAL_ACCOUNTS: 'acct_staff_1',
        APP_TRACKING_INTERNAL_DEVICES: 'DEV-UUID-1',
        APP_TRACKING_INTERNAL_EMAIL_DOMAINS: '@refly.ai, powerformer.net',
      },
      now,
    );
    assert.deepEqual(
      principalsRows.map((r) => [r.principal_type, r.principal_id]),
      [
        ['account', 'acct_staff_1'],
        ['device', 'dev-uuid-1'],
        ['email_domain', 'powerformer.net'],
        ['email_domain', 'refly.ai'],
      ],
    );

    // Re-emitting a duplicate `lost` for the same turn is still deduplicated by deterministic lost event_id.
    const dupLostAccepted = tracking.trackTurnFinished(
      {
        accountId: staleTurnRow.accountId,
        workspaceId: staleTurnRow.workspaceId,
        workspaceType: 'personal',
        studio: 'game',
        workType: 'game',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        turn_id: staleTurnRow.turnId,
        chat_id: staleTurnRow.chatId,
        work_id: staleTurnRow.workId,
        turn_index: staleTurnRow.turnIndex,
        outcome: 'lost',
        is_work_modified: false,
        is_usable_after_turn: false,
        is_work_usable_before_turn: false,
        duration_ms: 1000,
        tool_call_count: 0,
        tool_failure_count: 0,
        attachment_count: 0,
      },
    );
    assert.equal(dupLostAccepted, false, 'duplicate lost emission for the same turn_id must stay deduplicated');

    // Regression: if the same turn subsequently finishes cleanly, its real terminal settlement
    // MUST survive (distinct deterministic event_id from reconciled `lost`).
    const realSettlementAccepted = tracking.trackTurnFinished(
      {
        accountId: staleTurnRow.accountId,
        workspaceId: staleTurnRow.workspaceId,
        workspaceType: 'personal',
        studio: 'game',
        workType: 'game',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        turn_id: staleTurnRow.turnId,
        chat_id: staleTurnRow.chatId,
        work_id: staleTurnRow.workId,
        turn_index: staleTurnRow.turnIndex,
        outcome: 'success',
        is_work_modified: true,
        is_usable_after_turn: true,
        is_work_usable_before_turn: false,
        duration_ms: 5_000,
        model_id: 'claude-sonnet-4-5',
        tool_call_count: 2,
        tool_failure_count: 0,
        tool_sequence: ['file_write', 'opendesign_verify'],
        attachment_count: 0,
      },
    );
    assert.equal(realSettlementAccepted, true, 'real turn completion after a lost reconciliation must not be dropped');

    // Regression: a delayed media generation or export job that finishes after lost reconciliation
    // MUST still emit its real completion event (distinct deterministic event_id from lost).
    const delayedGenAccepted = tracking.trackGenerationFinished(
      {
        accountId: 'acct_stuck_1',
        workspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        studio: 'motion',
        workType: 'motion',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        generation_id: staleGenRow.id,
        attempt_no: 1,
        modality: 'image',
        model_id: 'seedream-5.5',
        model_provider: 'seedream',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'success',
        duration_ms: 4_000,
        work_id: staleGenRow.projectId,
      },
    );
    assert.equal(delayedGenAccepted, true, 'real generation completion after lost reconciliation must not be dropped');

    const delayedExpAccepted = tracking.trackExportFinished(
      {
        accountId: 'acct_stuck_1',
        workspaceId: 'ws_ext_stuck_1',
        workspaceType: 'personal',
        studio: 'motion',
        workType: 'motion',
        surface: 'cloud_web',
        traceId: randomUUID(),
      },
      {
        export_id: staleExpRow.id,
        attempt_no: 1,
        work_id: staleExpRow.projectId,
        format: 'mp4',
        has_manual_edit: false,
        caller: 'user',
        outcome: 'success',
        duration_ms: 6_000,
      },
    );
    assert.equal(delayedExpAccepted, true, 'real export completion after lost reconciliation must not be dropped');

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 6);
    const lostEvents = capture.events.filter((e) => e.properties.outcome === 'lost');
    const successTurn = capture.events.find(
      (e) => e.event === 'turn_finished' && e.properties.outcome === 'success',
    );
    const lostTurn = capture.events.find(
      (e) => e.event === 'turn_finished' && e.properties.outcome === 'lost',
    );
    assert.equal(lostEvents.length, 3);
    assert.deepEqual(
      lostEvents.map((e) => e.event).sort(),
      ['export_finished', 'generation_finished', 'turn_finished'],
    );
    for (const evt of lostEvents) {
      assert.equal(evt.properties.failure_category, undefined);
      assert.equal(evt.properties.failure_code, undefined);
    }
    assert.ok(lostTurn && successTurn);
    assert.equal(lostTurn.uuid, deterministicV2EventId('turn_finished', staleTurnRow.turnId, 'lost'));
    assert.equal(successTurn.uuid, deterministicV2EventId('turn_finished', staleTurnRow.turnId));
    assert.notEqual(lostTurn.uuid, successTurn.uuid);
  });

  it('TurnColdArchiveService respects disabled flag, redacts PII, prunes 30-day TTL, and runs stratified offline labeling', async () => {
    const disabledArchive = new TurnColdArchiveService({ enabled: false });
    assert.equal(
      await disabledArchive.writeTurnRecord({
        turnId: 't0',
        chatId: 'c0',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: new Date().toISOString(),
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: [],
        attachmentKinds: [],
        userText: 'secret',
      }),
      null,
    );

    const redacted = redactColdArchiveText(
      `Contact me at dev@example.com or https://secret.site/tok ${['sk', 'live', 'abcdefghijklmnop'].join('_')} 192.168.1.5 +1-415-555-1234`,
    );
    assert.doesNotMatch(redacted, /dev@example\.com|secret\.site|sk_live_|192\.168\.1\.5|415-555-1234/);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-cold-archive-'));
    try {
      const backend = new LocalFsColdArchiveBackend(tmpDir);
      const archive = new TurnColdArchiveService({ enabled: true, backend });
      const oldOccurredAt = '2026-10-01T00:00:00.000Z';
      const recentOccurredAt = '2026-12-07T08:00:00.000Z';

      await archive.writeTurnRecord({
        turnId: 'turn_expired',
        chatId: 'chat_old',
        workId: 'work_old',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: oldOccurredAt,
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a puzzle game',
      });

      const failedRec = await archive.writeTurnRecord({
        turnId: 'turn_err_1',
        chatId: 'chat_1',
        workId: 'work_1',
        workType: 'game',
        studio: 'game',
        turnIndex: 2,
        occurredAt: recentOccurredAt,
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'failure',
        failureStage: 'tool',
        failureCode: 'tool_execution_failed',
        failureCategory: 'product',
        isWorkModified: false,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: true,
        toolSequence: ['opendesign_edit'],
        toolCalls: [
          {
            toolName: 'opendesign_edit',
            status: 'failed',
            inputText: 'edit by bob@company.com',
            outputText: `error ${['sk', 'live', '1234567890123456'].join('_')}`,
          },
          {
            toolName: 'other_tool',
            status: 'completed',
            inputText: '{"output_role":"deliverable","filename":"poster.png"}',
            outputText: JSON.stringify({ text: '{"job":{"outputRole":"deliverable","state":"queued"}}' }),
          },
          {
            toolName: 'other_tool',
            status: 'completed',
            inputText: '{"output_role":"component',
            outputText: '{"job":{"outputRole":"comp',
          },
        ],
        attachmentKinds: ['runtime_errors'],
        userText: 'Fix broken jump bug, email bob@company.com',
      });
      assert.ok(failedRec);
      assert.doesNotMatch(failedRec.redacted_user_intent, /bob@company\.com/);
      // Cold archive MUST be strictly anonymous: no account_id/workspace_id, only irreversible anon_session_key
      const serializedRecord = JSON.stringify(failedRec);
      assert.equal('account_id' in failedRec, false);
      assert.equal('workspace_id' in failedRec, false);
      assert.doesNotMatch(serializedRecord, /acct_1|bob@company\.com|sk_live_/);
      assert.match(failedRec.anon_session_key, /^anon_[0-9a-f]{32}$/);
      assert.equal(failedRec.redacted_tool_calls?.length, 3);
      assert.doesNotMatch(serializedRecord, /output_?role|deliverable|component/i);
      assert.match(serializedRecord, /poster.png/);
      assert.match(serializedRecord, /queued/);
      assert.equal(failedRec.redacted_tool_calls?.[0]?.tool_name, 'opendesign_edit');

      // Verify S3/Object-storage StoragePortColdArchiveBackend round-trip + prune
      const s3Objects = new Map<string, Buffer>();
      const s3Backend = new StoragePortColdArchiveBackend({
        async putObject(key, body) {
          if (typeof body === 'string') {
            s3Objects.set(key, Buffer.from(body, 'utf8'));
          } else if (body instanceof Uint8Array) {
            s3Objects.set(key, Buffer.from(body));
          } else {
            throw new Error('Unexpected stream body in test');
          }
        },
        async getObjectBuffer(key) {
          const found = s3Objects.get(key);
          if (!found) throw new Error('NoSuchKey');
          return found;
        },
        async deleteObject(key) {
          s3Objects.delete(key);
        },
        async listKeys(prefix) {
          return [...s3Objects.keys()].filter((k) => k.startsWith(prefix));
        },
      });
      const s3Archive = new TurnColdArchiveService({ enabled: true, backend: s3Backend, salt: 'test-salt' });
      await s3Archive.writeTurnRecord({
        turnId: 'turn_s3_1',
        chatId: 'chat_s3',
        workType: 'motion',
        studio: 'motion',
        turnIndex: 1,
        occurredAt: recentOccurredAt,
        accountId: 'acct_secret_s3',
        workspaceType: 'team',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: [],
        attachmentKinds: [],
      });
      const s3Read = await s3Archive.readRecordsForDate('2026-12-07');
      assert.equal(s3Read.length, 1);
      assert.doesNotMatch(JSON.stringify(s3Read[0]), /acct_secret_s3/);
      assert.equal(await s3Archive.pruneExpired(new Date('2027-02-01T00:00:00.000Z')), 1);

      // Prune records older than 30 days
      const pruneNow = new Date(Date.parse(oldOccurredAt) + (COLD_ARCHIVE_TTL_DAYS + 2) * 86_400_000);
      const deleted = await archive.pruneExpired(pruneNow);
      assert.equal(deleted, 1);

      const remaining = await archive.readRecordsForDate('2026-12-07');
      assert.equal(remaining.length, 1);

      resetMetricsForTests();
      const capture = createPosthogCapture();
      const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
      const batchRes = await runOfflineTurnLabelingBatch({
        records: remaining,
        cloudTracking: tracking,
        labelVersion: 'v2.0',
        successSampleRate: 0.1,
      });
      assert.equal(batchRes.selected, 1);
      assert.equal(batchRes.emitted, 1);

      await tracking.shutdown({ timeoutMs: 2000 });
      assert.equal(capture.events.length, 1);
      const labeled = capture.events[0]!;
      assert.equal(labeled.event, 'turn_labeled');
      assert.equal(labeled.timestamp, recentOccurredAt);
      assert.equal(labeled.properties.emitter, 'offline');
      assert.ok((await metricsRegistry.metrics()).includes(
        'opengame_tracking_v2_events_total{event_name="turn_labeled",emitter="offline",surface="cloud_web"} 1\n',
      ));
      assert.equal(labeled.properties.account_id, null);
      assert.equal(labeled.properties.workspace_id, null);
      assert.equal(labeled.properties.workspace_type, 'personal');
      assert.match(String(labeled.properties.distinct_id), /^anon_[0-9a-f]{32}$/);
      assert.equal(labeled.properties.sample_reason, 'error_forced');
      assert.equal(labeled.properties.sample_weight, 1);
      assert.equal(labeled.properties.is_correction, true);
      assert.equal(labeled.properties.correction_kind, 'not_working');
      assert.equal(labeled.properties.failure_type, 'tool_error');
      assert.equal(labeled.properties.device_id, null);
      assert.equal(labeled.properties.is_bot, false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('CI Schema-Lock gate catches breaking removals/tightening (including validation constraints & event flags) and permits version-bumped evolution', () => {
    const baseline = exportV2SchemaSnapshot();
    // Snapshot must serialize validation constraints for runtime-enforced fields.
    assert.equal(baseline.events.search_finished!.fields.query_text!.maxLength, 100);
    assert.equal(baseline.events.search_finished!.fields.query_text!.allowFreeText, true);
    assert.equal(baseline.events.page_viewed!.requireTraceId, false);
    assert.equal(baseline.events.page_viewed!.priority, 'P0');

    const broken = structuredClone(baseline);
    delete broken.events.turn_finished!.fields.tool_sequence;
    broken.events.page_viewed!.fields.page!.enumValues = broken.events.page_viewed!.fields.page!.enumValues!.filter(
      (v) => v !== 'share',
    );
    broken.events.work_created!.fields.template_id!.required = true;
    broken.events.search_finished!.fields.query_text!.maxLength = 10;
    broken.events.search_finished!.fields.query_text!.allowFreeText = false;
    broken.common.account_id!.pattern = '^acct_[0-9]+$';
    broken.events.feedback_submitted!.fields.score!.min = 5;
    broken.events.feedback_submitted!.fields.score!.max = 8;
    broken.events.feedback_submitted!.fields.reason_tags!.maxItems = 1;
    broken.events.page_viewed!.requireTraceId = true;
    broken.events.page_viewed!.priority = 'P1';
    broken.common.new_required_common = { type: 'string', required: true, nullable: false };
    broken.events.work_created!.fields.new_required_field = { type: 'string', required: true, nullable: false };

    const failed = detectBreakingSchemaChanges(baseline, broken);
    assert.equal(failed.ok, false);
    assert.ok(failed.violations.some((v) => v.includes('removed field events.turn_finished.tool_sequence')));
    assert.ok(failed.violations.some((v) => v.includes('removed enum value "share"')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.work_created.template_id required')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.search_finished.query_text maxLength')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.search_finished.query_text allowFreeText')));
    assert.ok(failed.violations.some((v) => v.includes('tightened/changed common.account_id pattern')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.score min')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.score max')));
    assert.ok(failed.violations.some((v) => v.includes('tightened events.feedback_submitted.reason_tags maxItems')));
    assert.ok(failed.violations.some((v) => v.includes('tightened page_viewed requireTraceId')));
    assert.ok(failed.violations.some((v) => v.includes('changed priority of page_viewed')));
    assert.ok(failed.violations.some((v) => v.includes('added new required field common.new_required_common')));
    assert.ok(failed.violations.some((v) => v.includes('added new required field events.work_created.new_required_field')));

    // Adding an optional field without version bump stays backward-compatible.
    const additiveOptional = structuredClone(baseline);
    additiveOptional.events.work_created!.fields.optional_hint = { type: 'string', required: false, nullable: false };
    assert.equal(detectBreakingSchemaChanges(baseline, additiveOptional).ok, true);

    const bumped = { ...broken, schemaVersion: baseline.schemaVersion + 1 };
    assert.equal(detectBreakingSchemaChanges(baseline, bumped).ok, true);
  });
});

describe('OpenDesign Tracking v2 — HTTP Endpoints (/feedback, /internal/tracking, share __od_track)', () => {
  it('POST /motion-api/feedback emits feedback_submitted without note and /internal/tracking enforces internal token', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const INTERNAL_TOKEN = 'secret-internal-token-123';
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_fb_1',
      appUserId: 'acct_fb_1',
      email: 'creator@example.test',
      displayName: 'Creator',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_fb_1',
      workspaceName: 'Personal',
      role: 'owner',
    });
    const session = await createBrowserSession(store, {
      userId: projected.user.id,
      workspaceId: projected.workspace.id,
    });
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const insertedFeedbackRows: Array<Record<string, unknown>> = [];
    const feedbackStore = new Map<string, Record<string, unknown>>();
    const fakeFeedbackDb = {
      insert() {
        return {
          values(row: Record<string, unknown>) {
            return {
              onConflictDoUpdate(opts: { set: Record<string, unknown> }) {
                return {
                  async returning() {
                    const key = String(row.feedbackId);
                    const existing = feedbackStore.get(key);
                    if (existing) {
                      if (existing.accountId !== row.accountId) {
                        return [];
                      }
                      const merged = { ...existing, ...opts.set };
                      feedbackStore.set(key, merged);
                      insertedFeedbackRows.push(merged);
                      return [{ feedbackId: key }];
                    }
                    feedbackStore.set(key, row);
                    insertedFeedbackRows.push(row);
                    return [{ feedbackId: key }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const { app, cloudTracking } = createApiApp({
      config,
      db: fakeFeedbackDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const fbRes = await app.request('/motion-api/feedback', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
      },
      body: JSON.stringify({
        feedbackScene: 'export',
        action: 'rate',
        rating: 'positive',
        score: 9,
        reasonTags: ['great_quality'],
        note: 'Super sharp export — my email is private@secret.test',
        exportId: 'exp_fb_1',
        workId: 'work_fb_1',
        studio: 'motion',
        workType: 'motion',
      }),
    });
    assert.equal(fbRes.status, 201);
    const fbJson = (await fbRes.json()) as { ok: boolean; submissionId: string; feedbackId: string };
    assert.equal(fbJson.ok, true);
    assert.ok(fbJson.submissionId);
    assert.equal(fbJson.feedbackId, 'export:acct_fb_1:exp_fb_1');

    // Internal tracking endpoints fail closed without valid token
    const unauthDim = await app.request('/internal/tracking/dimensions/contract-enums');
    assert.equal(unauthDim.status, 401);
    const badTokenDim = await app.request('/internal/tracking/dimensions/contract-enums', {
      headers: { 'x-internal-token': 'wrong-token' },
    });
    assert.equal(badTokenDim.status, 401);
    const okDim = await app.request('/internal/tracking/dimensions/contract-enums', {
      headers: { 'x-internal-token': INTERNAL_TOKEN },
    });
    assert.equal(okDim.status, 200);
    const dimBody = (await okDim.json()) as { rows: Array<{ enum_group: string; enum_value: string }> };
    assert.ok(dimBody.rows.length > 50);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    const fbEvt = capture.events[0]!;
    assert.equal(fbEvt.event, 'feedback_submitted');
    assert.equal(fbEvt.properties.has_note, true);
    assert.equal(fbEvt.properties.score, 9);
    assert.equal(fbEvt.properties.export_id, 'exp_fb_1');
    assert.doesNotMatch(JSON.stringify(fbEvt), /private@secret\.test|Super sharp export/);
    assert.equal(insertedFeedbackRows.length, 1);
    assert.equal(insertedFeedbackRows[0]?.note, 'Super sharp export — my email is private@secret.test');
  });

  it('excludes rejected stability signals from V2 drops while preserving host callbacks and V2 rejections', async t => {
    resetMetricsForTests();
    const origin = 'https://blocked.example.test';
    const drops: string[] = [];
    const { app, cloudTracking } = createApiApp({
      config: parseConfig({
        NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: origin, AUTH_MODE: 'dev',
        SESSION_SECRET: '0'.repeat(32), MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://localhost:5432/test', REDIS_URL: 'redis://localhost:6379',
      }),
      db: {} as Database, storage: {} as StoragePort, queues: {} as ApiQueuesPort, eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true, trackingEnv: baseTestEnv({ APP_TRACKING_ENV: 'production' }),
      trackingOptions: {
        posthogFetch: createPosthogCapture().fetchFn, prodHostAllowlist: ['open-design.ai'],
        onDroppedEvent: reason => drops.push(reason),
      },
    });
    t.after(() => cloudTracking.shutdown());
    const post = (path: string) => app.request(origin + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ signal: 'editor_draft_lost' }),
    });
    const metric = 'opengame_tracking_v2_dropped_total{reason="prod_host_not_allowlisted",event_name="other"}';
    for (const prefix of [LEGACY_API_PREFIX, CLOUD_API_PREFIX]) {
      assert.equal((await post(prefix + '/tracking/stability-signal')).status, 204);
    }
    assert.deepEqual(drops, Array(2).fill('prod_host_not_allowlisted'));
    assert.ok((await metricsRegistry.metrics()).includes(`${metric} 0\n`));
    assert.equal((await post(LEGACY_API_PREFIX + '/tracking')).status, 202);
    assert.ok((await metricsRegistry.metrics()).includes(`${metric} 1\n`));
    assert.deepEqual(await (await post(CLOUD_API_PREFIX + '/tracking/webmcp')).json(), { accepted: false });
    assert.ok((await metricsRegistry.metrics()).includes(`${metric} 2\n`));
    assert.deepEqual(drops, Array(4).fill('prod_host_not_allowlisted'));
  });

  it('validates WebMCP reports on both browser routes and emits one server event per call', async () => {
    const capture = createPosthogCapture();
    const origin = 'https://app.open-design.ai';
    const { app, cloudTracking } = createApiApp({
      config: parseConfig({
        NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: origin, AUTH_MODE: 'dev',
        SESSION_SECRET: '0'.repeat(32), MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://localhost:5432/test', REDIS_URL: 'redis://localhost:6379',
      }),
      db: {} as Database, storage: {} as StoragePort, queues: {} as ApiQueuesPort, eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true, trackingEnv: baseTestEnv(), trackingOptions: { posthogFetch: capture.fetchFn },
    });
    const device = randomUUID();
    const payload = {
      call_id: randomUUID(), tool_name: 'openmotion_studio_seek', outcome: 'failure', duration_ms: 18,
      failure_code: 'invalid_arguments', failure_category: 'user', work_id: 'motion_1', studio: 'motion',
    };
    const post = (prefix: string, body: unknown, extraHeaders?: Record<string, string>) =>
      app.request(`${origin}/${prefix}/tracking/webmcp`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
          'x-od-device-id': device, ...extraHeaders },
        body: JSON.stringify(body),
      });
    assert.deepEqual(await (await post('motion-api', payload)).json(), { accepted: true });
    assert.equal((await post('cloud-api', payload)).status, 202);
    assert.deepEqual(await (await post('motion-api', { ...payload, call_id: randomUUID() }, { dnt: '1' })).json(), { accepted: false });
    assert.deepEqual(await (await post('motion-api', { ...payload, call_id: randomUUID() }, { 'sec-gpc': '1' })).json(), { accepted: false });
    assert.equal((await post('motion-api', payload, { origin: 'https://unrelated.test' })).status, 403);
    for (const rejected of [
      { tool_name: 'unknown_tool' }, { outcome: 'partial' }, { duration_ms: -1 }, { studio: 'other' },
      { failure_category: undefined }, { failure_code: 'unknown' }, { work_id: 'https://example.test/private' }, { prompt: 'private' },
    ]) {
      assert.equal((await post('motion-api', { ...payload, ...rejected })).status, 400);
    }
    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]?.event, 'tool_call_finished');
    assert.deepEqual(
      Object.fromEntries(['emitter', 'surface', 'caller', 'is_internal_probe', 'studio', 'work_id', 'tool_name',
        'tool_call_id', 'distinct_id', 'outcome', 'failure_code', 'failure_category', 'duration_ms']
        .map(key => [key, capture.events[0]?.properties[key]])),
      {
        emitter: 'server', surface: 'cloud_web', caller: 'user', is_internal_probe: false, studio: 'motion',
        work_id: 'motion_1', tool_name: 'opendesign_studio_action', tool_call_id: payload.call_id, distinct_id: device,
        outcome: 'failure', failure_code: 'invalid_arguments', failure_category: 'user', duration_ms: 18,
      },
    );
  });

  it('publicPreviewRoutes injects deterministic v2 share script and server-stamps /share/.../__od_track', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const shareOrigin = 'https://share.open-design.ai';
    const appOrigin = 'https://app.open-design.ai';
    const slug = randomUUID();
    const rawHtml = Buffer.from('<!doctype html><html><body><a data-od-share-cta href="https://app.open-design.ai/">Remix</a></body></html>');

    const routes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare(_s, name) {
          assert.equal(name, 'index.html');
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      { cloudTracking },
    );
    const app = new Hono();
    app.route('/share/game', routes);

    const htmlRes1 = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
    const htmlRes2 = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
    assert.equal(htmlRes1.status, 200);
    const text1 = await htmlRes1.text();
    const text2 = await htmlRes2.text();
    assert.equal(text1, text2, 'Share HTML with injected v2 snippet must remain byte-for-byte deterministic');
    assert.match(text1, /data-od-tracking-v2="1"/);
    assert.match(text1, /__od_track/);
    assert.match(text1, /pkt\.trace_id=traceId/);

    // Track endpoint stamps authoritative share_id & work_id even if client attempts to spoof them
    const devId = randomUUID();
    const visId = randomUUID();
    const loadId = randomUUID();
    const trackRes = await app.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
        'cf-ipcountry': 'JP',
      },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: {
              page: 'studio', // should be overwritten to 'share'
              share_id: 'spoofed_share', // should be overwritten to slug
              work_id: 'spoofed_work', // should be overwritten to work_shared_42
              is_owner_view: true, // should be overwritten to false
              referrer_kind: 'wechat',
            },
          },
          {
            event_name: 'work_load_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            trace_id: loadId,
            properties: {
              load_id: loadId,
              work_id: 'spoofed_work',
              load_scene: 'gallery',
              share_id: 'spoofed_share',
              is_owner_view: true,
              outcome: 'success',
              duration_ms: 410,
            },
          },
          {
            // Non-share event must be ignored
            event_name: 'search_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { search_id: randomUUID(), search_scope: 'work', query_text: 'x', result_count: 1, duration_ms: 1 },
          },
        ],
      }),
    });
    assert.equal(trackRes.status, 202);
    const trackJson = (await trackRes.json()) as { acceptedCount: number };
    assert.equal(trackJson.acceptedCount, 2);

    // DNT header suppresses beacon
    const dntRes = await app.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', dnt: '1' },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { page: 'share' },
          },
        ],
      }),
    });
    assert.equal(dntRes.status, 202);
    assert.equal(((await dntRes.json()) as { acceptedCount: number }).acceptedCount, 0);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 2);
    const pvEvent = capture.events.find((e) => e.event === 'page_viewed')!;
    const loadEvent = capture.events.find((e) => e.event === 'work_load_finished')!;
    assert.equal(pvEvent.properties.page, 'share');
    assert.equal(pvEvent.properties.share_id, slug);
    assert.equal(pvEvent.properties.work_id, 'work_shared_42');
    assert.equal(pvEvent.properties.is_owner_view, false);
    assert.equal(pvEvent.properties.country, 'JP');
    assert.equal(loadEvent.properties.load_scene, 'share_page');
    assert.equal(loadEvent.properties.share_id, slug);
    assert.equal(loadEvent.properties.work_id, 'work_shared_42');
    assert.equal(loadEvent.properties.trace_id, loadId);

    // Production reverse proxy: x-forwarded-host allowlists share.open-design.ai even when internal request URL is 127.0.0.1
    const prodCapture = createPosthogCapture();
    const prodTracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_key_share',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
      },
      { posthogFetch: prodCapture.fetchFn, prodHostAllowlist: ['share.open-design.ai'] },
    );
    const prodRoutes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      { cloudTracking: prodTracking },
    );
    const prodApp = new Hono();
    prodApp.route('/share/game', prodRoutes);
    const proxyRes = await prodApp.request(`http://127.0.0.1:8787/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-host': 'share.open-design.ai',
        'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
      },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { page: 'share' },
          },
        ],
      }),
    });
    assert.equal(proxyRes.status, 202);
    assert.equal(((await proxyRes.json()) as { acceptedCount: number }).acceptedCount, 1);
    await prodTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(prodCapture.events.length, 1);

    // Rate limiting on /:slug/__od_track rejects over-budget IP and per-slug traffic with 429 BEFORE DB lookup.
    const rlCapture = createPosthogCapture();
    const rlTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: rlCapture.fetchFn });
    let metaLookups = 0;
    const rlRoutes = publicPreviewRoutes(
      'game',
      {
        origin: shareOrigin,
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          metaLookups += 1;
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      {
        cloudTracking: rlTracking,
        rateLimiter: new WindowedRateLimiter(),
        trustProxyHops: 1,
        shareTrackLimits: { perIpPerMin: 2, perSlugPerMin: 3, globalPerMin: 10 },
      },
    );
    const rlApp = new Hono();
    rlApp.route('/share/game', rlRoutes);
    const sendBeacon = (clientIp: string) =>
      rlApp.request(`${shareOrigin}/share/game/${slug}/__od_track`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': clientIp,
          'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
        },
        body: JSON.stringify({
          device_id: devId,
          events: [
            {
              event_name: 'page_viewed',
              event_id: randomUUID(),
              occurred_at: new Date().toISOString(),
              visit_id: visId,
              properties: { page: 'share' },
            },
          ],
        }),
      });

    // IP 1: 2 requests succeed, 3rd hits per-IP 429 without calling getShareTrackingMeta
    assert.equal((await sendBeacon('203.0.113.10')).status, 202);
    assert.equal((await sendBeacon('203.0.113.10')).status, 202);
    assert.equal((await sendBeacon('203.0.113.10')).status, 429);
    assert.equal(metaLookups, 2, 'rate-limited IP must not trigger getShareTrackingMeta DB lookup');

    // IP 2: 1st request succeeds (consuming slug budget 3/3); 2nd hits per-slug 429 before DB lookup
    assert.equal((await sendBeacon('203.0.113.11')).status, 202);
    assert.equal((await sendBeacon('203.0.113.11')).status, 429);
    assert.equal(metaLookups, 3, 'per-slug rate limit must reject before getShareTrackingMeta DB lookup');
    await rlTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(rlCapture.events.length, 3);
  });

  it('prevents share_created double-count on snapshot update, skips export_finished on ?report=1, and pairs hook_id+entry_id in AMR auth handoff', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });

    // 1. GameWebPublishService: initial publish emits share_created, updating existing link does NOT, new_link DOES
    const auth: AuthContext = {
      userId: 'u_1',
      appUserId: 'acct_pub_1',
      workspaceId: 'ws_local_1',
      externalWorkspaceId: 'ws_ext_pub_1',
      workspaceType: 'personal',
      email: 'pub@example.test',
      role: 'owner',
      scopes: ['projects:read', 'projects:write'],
      authMode: 'oidc',
      authMethod: 'session_cookie',
      effectiveWriteAccess: 'writable',
    };
    let currentRow: GamePublication | null = null;
    let revSeq = 0;
    const pubStore: GamePublicationStore = {
      async byGame() {
        return currentRow;
      },
      async bySlug(slug) {
        return currentRow && currentRow.slug === slug ? currentRow : null;
      },
      async mutate(_id, update) {
        currentRow = await update(currentRow);
        return currentRow;
      },
    };
    const fakeProjects: GameProjectReadPort = {
      async getProject(_a, id) {
        const now = new Date().toISOString();
        return {
          id,
          workspaceId: auth.workspaceId,
          ownerUserId: auth.userId,
          title: 'Arcade Test',
          description: '',
          genre: 'casual',
          style: 'pixel',
          status: 'ready',
          playableAd: false,
          cover: null,
          revision: 'rev_0',
          createdAt: now,
          updatedAt: now,
          tags: [],
        };
      },
      async searchProjects() {
        return [];
      },
    };
    const fakeFiles = {
      dataDir: '/tmp',
      async inspect() {
        revSeq += 1;
        return { revision: `rev_${revSeq}`, fileCount: 2, totalBytes: 256 };
      },
      async export() {
        return Buffer.from('PK\x03\x04');
      },
    } as unknown as GameBundleFiles;
    const pubService = new GameWebPublishService({
      projects: fakeProjects,
      files: fakeFiles,
      store: pubStore,
      origin: 'https://share.open-design.ai',
      cloudTracking,
    });

    await pubService.change(auth, 'game_pub_1', 'publish'); // creates link -> emits 1
    await pubService.change(auth, 'game_pub_1', 'publish'); // updates existing link -> emits 0
    await pubService.change(auth, 'game_pub_1', 'new_link'); // regenerates link -> emits 1

    // 2. Game export route: invalid bundle emits validation/invalid_project/user; valid zip emits success once
    const exportRouter = gameFileRoutes(
      pubService,
      async (c, next) => {
        c.set('auth', auth);
        await next();
      },
      { cloudTracking },
    );
    const badBundleRes = await exportRouter.request('/game_pub_1/export?bundle=invalid');
    assert.equal(badBundleRes.status, 400);
    const okZipRes = await exportRouter.request('/game_pub_1/export');
    assert.equal(okZipRes.status, 200);

    // 3. Auth handoff: GET /auth/login pairs hook_id with auto-generated entry_id + trace_id;
    //    POST /auth/one-tap reads top-level firstTouch/lastTouch and pairs x-od-hook-id + x-od-entry-id.
    const authStore = new InMemoryAuthStore();
    const authCache = new InMemoryAuthCache();
    const authConfig = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/oauth',
      OIDC_CLIENT_ID: 'od-client',
      OIDC_CLIENT_SECRET: 'od-secret',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      OPENDESIGN_API_URL: 'https://amr-api.open-design.ai',
      OPENDESIGN_ONE_TAP_INTERNAL_URL: 'http://amr-internal.local:8080',
      OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'onetap-secret',
      OPENDESIGN_INTERNAL_API_TOKEN: 'internal-secret',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    const oidc = new OidcService(
      {
        issuer: 'https://amr-api.open-design.ai/oauth',
        clientId: 'od-client',
        clientSecret: 'od-secret',
        callbackUrl: 'https://app.open-design.ai/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: 'https://amr-api.open-design.ai/oauth',
          authorization_endpoint: 'https://amr-api.open-design.ai/oauth/authorize',
          token_endpoint: 'https://amr-api.open-design.ai/oauth/token',
          jwks_uri: 'https://amr-api.open-design.ai/oauth/jwks',
        },
      },
      authCache,
    );
    const capturedOneTapCalls: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://amr-api.open-design.ai',
      internalToken: 'internal-secret',
      oneTapApiUrl: 'http://amr-internal.local:8080',
      oneTapInternalToken: 'onetap-secret',
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/one-tap/challenge')) {
          return Response.json({
            challengeId: 'ch_1',
            nonce: 'nonce_1',
            clientId: 'gid-1',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          });
        }
        if (url.endsWith('/api/internal/auth/one-tap/exchange')) {
          const hdrs: Record<string, string> = {};
          new Headers(init?.headers).forEach((v, k) => {
            hdrs[k.toLowerCase()] = v;
          });
          capturedOneTapCalls.push({
            headers: hdrs,
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          });
          return Response.json({
            ok: true,
            authUserId: 'amr_u_1',
            appUserId: 'app_u_1',
            email: 'onetap@example.test',
            name: 'OneTap User',
            image: null,
            isNewUser: false,
            planTier: 'free',
          });
        }
        return Response.json({
          active: true,
          status: 'active',
          authUserId: 'amr_u_1',
          appUserId: 'app_u_1',
          email: 'onetap@example.test',
          name: 'OneTap User',
          image: null,
          workspace: {
            workspaceId: 'ws_ext_ot_1',
            workspaceName: 'Personal',
            workspaceType: 'personal',
            workspaceMemberId: 'wm_ot_1',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        });
      },
    });
    const authApp = createAuthRoutes({
      config: authConfig,
      store: authStore,
      cache: authCache,
      oidc,
      amrIdentity,
      cloudTracking,
    });

    const loginRes = await authApp.request('/auth/login?hook_id=header_signin&studio=game', {
      headers: { 'x-od-trace-id': 'trace_login_99' },
    });
    assert.equal(loginRes.status, 302);
    const redirectLocation = new URL(loginRes.headers.get('location')!);
    assert.equal(redirectLocation.searchParams.get('surface'), 'cloud_web');
    assert.equal(redirectLocation.searchParams.get('hook_id'), 'header_signin');
    assert.ok(redirectLocation.searchParams.get('entry_id'), 'hook_id must always be paired with entry_id for AMR');
    assert.equal(redirectLocation.searchParams.get('trace_id'), 'trace_login_99');

    const { challengeId, challengeCookie } = await requestOneTapChallenge(authApp, authConfig.APP_PUBLIC_ORIGIN);
    const oneTapRes = await authApp.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: 'https://app.open-design.ai',
        'content-type': 'application/json',
        Cookie: challengeCookie,
      },
      body: JSON.stringify({
        challengeId,
        idToken: 'id_tok_1',
        firstTouch: { utm_source: 'x', referrer_kind: 'x' },
        lastTouch: { ref_share_id: 'share_99' },
      }),
    });
    assert.equal(oneTapRes.status, 200);
    assert.equal(capturedOneTapCalls.length, 1);
    const otCall = capturedOneTapCalls[0]!;
    assert.equal(otCall.headers['x-od-hook-id'], 'onetap_prompt');
    assert.ok(otCall.headers['x-od-entry-id'], 'x-od-hook-id must always be paired with x-od-entry-id');
    const sentAttr = otCall.body.attribution as Record<string, unknown>;
    assert.deepEqual(sentAttr.firstTouch, { utm_source: 'x', referrer_kind: 'x' });
    assert.deepEqual(sentAttr.lastTouch, { ref_share_id: 'share_99' });

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    const shares = capture.events.filter((e) => e.event === 'share_created');
    assert.equal(shares.length, 2, 'Updating an existing live share must not double-count share_created');
    assert.equal(shares[0]!.properties.is_regenerated, false);
    assert.equal(shares[1]!.properties.is_regenerated, true);

    const exportsEvents = capture.events.filter((e) => e.event === 'export_finished');
    assert.equal(exportsEvents.length, 2);
    const failedExport = exportsEvents.find((e) => e.properties.outcome === 'failure')!;
    assert.equal(failedExport.properties.failure_stage, 'validation');
    assert.equal(failedExport.properties.failure_code, 'invalid_project');
    assert.equal(failedExport.properties.failure_category, 'user');
  });

  it('POST /internal/tracking/label-turns enriches cold-archive records for feedback_forced and abandoned_forced stratified sampling', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const INTERNAL_TOKEN = 'secret-label-token-456';
    const now = new Date('2026-12-08T12:00:00.000Z');
    const oldTurnAt = new Date(now.getTime() - 30 * 60 * 60_000); // 30h before evaluation (>24h)
    const recentTurnAt = new Date(now.getTime() - 4 * 60 * 60_000); // 4h before evaluation (<=24h)
    const targetDate = oldTurnAt.toISOString().slice(0, 10);

    const makeArchiveRecord = (overrides: Partial<TurnColdArchiveRecord>): TurnColdArchiveRecord => ({
      turn_id: 'turn_base',
      chat_id: 'chat_base',
      anon_session_key: `anon_${'0'.repeat(32)}`,
      work_id: 'work_base',
      work_type: 'game',
      studio: 'game',
      turn_index: 1,
      occurred_at: oldTurnAt.toISOString(),
      expires_at: new Date(oldTurnAt.getTime() + 30 * 86_400_000).toISOString(),
      workspace_type: 'personal',
      outcome: 'success',
      is_work_modified: true,
      is_usable_after_turn: false,
      is_work_usable_before_turn: false,
      tool_sequence: ['opendesign_init'],
      attachment_kinds: [],
      redacted_user_intent: 'Build an arcade shooter',
      redacted_assistant_summary: 'Created initial scaffold',
      ...overrides,
    });

    // 1. Direct unit test of enrichTurnArchiveRecordsForLabeling covering all edge cases
    const feedbackRows = [
      // Active negative feedback -> feedback_forced (even if a newer export-scene row shares the turn_id)
      {
        turnId: 'turn_fb_neg',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_neg',
        feedbackScene: 'export',
        action: 'rate',
        rating: null,
        createdAt: new Date('2026-12-07T10:00:00.000Z'),
        updatedAt: new Date('2026-12-07T10:00:00.000Z'),
      },
      // Older positive superseded by newer update->negative -> feedback_forced
      {
        turnId: 'turn_fb_updated_neg',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'positive',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_updated_neg',
        feedbackScene: 'turn',
        action: 'update',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T08:00:00.000Z'),
      },
      // Cleared feedback -> NOT feedback_forced
      {
        turnId: 'turn_fb_cleared',
        feedbackScene: 'turn',
        action: 'clear',
        rating: 'none',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T08:30:00.000Z'),
      },
      // Older negative superseded by newer positive -> NOT feedback_forced
      {
        turnId: 'turn_fb_updated_pos',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'negative',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T07:00:00.000Z'),
      },
      {
        turnId: 'turn_fb_updated_pos',
        feedbackScene: 'turn',
        action: 'update',
        rating: 'positive',
        createdAt: new Date('2026-12-07T07:00:00.000Z'),
        updatedAt: new Date('2026-12-07T09:00:00.000Z'),
      },
    ];

    const turnRunRows = [
      // Negative feedback turn in usable chat (isolates feedback_forced)
      {
        chatId: 'chat_fb_neg',
        workId: 'work_fb_neg',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_updated_neg',
        workId: 'work_fb_updated_neg',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_cleared',
        workId: 'work_fb_cleared',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_fb_updated_pos',
        workId: 'work_fb_updated_pos',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Abandoned creation chat: work_id present, not usable before, last turn >24h, no milestone -> abandoned_forced
      {
        chatId: 'chat_abandoned',
        workId: 'work_abandoned',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Turn 1 where work_id was created mid-turn (null in tracking_turn_runs, set in cold archive), >24h, no milestone -> abandoned_forced
      {
        chatId: 'chat_abandoned_midturn',
        workId: null,
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Active creation chat: Turn 1 >24h ago, Turn 2 4h ago -> NOT abandoned
      {
        chatId: 'chat_recent_active',
        workId: 'work_recent_active',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      {
        chatId: 'chat_recent_active',
        workId: 'work_recent_active',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: recentTurnAt,
        heartbeatAt: recentTurnAt,
        settledAt: recentTurnAt,
      },
      // Creation chat whose work reached usable milestone -> NOT abandoned
      {
        chatId: 'chat_usable',
        workId: 'work_usable',
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Revision chat on already-usable work -> NOT abandoned
      {
        chatId: 'chat_already_usable',
        workId: 'work_already_usable',
        isWorkUsableBeforeTurn: true,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
      // Consult chat without work_id -> NOT abandoned
      {
        chatId: 'chat_consult',
        workId: null,
        isWorkUsableBeforeTurn: false,
        status: 'settled',
        startedAt: oldTurnAt,
        heartbeatAt: oldTurnAt,
        settledAt: oldTurnAt,
      },
    ];

    const milestoneRows = [
      { workId: 'work_fb_neg' },
      { workId: 'work_fb_updated_neg' },
      { workId: 'work_fb_cleared' },
      { workId: 'work_fb_updated_pos' },
      { workId: 'work_usable' },
    ];

    let selectCount = 0;
    const fakeDb = {
      select() {
        return {
          from(table: unknown) {
            selectCount += 1;
            const rowsForTable =
              table === workFeedback
                ? feedbackRows
                : table === trackingTurnRuns
                  ? turnRunRows
                  : table === workUsableMilestones
                    ? milestoneRows
                    : [];
            return {
              where() {
                return Object.assign(Promise.resolve(rowsForTable), {
                  orderBy() {
                    return Promise.resolve(rowsForTable);
                  },
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    // Empty input short-circuits with zero DB queries
    assert.deepEqual(await enrichTurnArchiveRecordsForLabeling({ db: fakeDb, records: [], now }), []);
    assert.equal(selectCount, 0);

    const inputRecords: TurnColdArchiveRecord[] = [
      makeArchiveRecord({ turn_id: 'turn_fb_neg', chat_id: 'chat_fb_neg', work_id: 'work_fb_neg' }),
      makeArchiveRecord({ turn_id: 'turn_fb_updated_neg', chat_id: 'chat_fb_updated_neg', work_id: 'work_fb_updated_neg' }),
      makeArchiveRecord({ turn_id: 'turn_fb_cleared', chat_id: 'chat_fb_cleared', work_id: 'work_fb_cleared' }),
      makeArchiveRecord({ turn_id: 'turn_fb_updated_pos', chat_id: 'chat_fb_updated_pos', work_id: 'work_fb_updated_pos' }),
      makeArchiveRecord({ turn_id: 'turn_abandoned', chat_id: 'chat_abandoned', work_id: 'work_abandoned' }),
      makeArchiveRecord({ turn_id: 'turn_abandoned_midturn', chat_id: 'chat_abandoned_midturn', work_id: 'work_abandoned_midturn' }),
      makeArchiveRecord({ turn_id: 'turn_recent_active', chat_id: 'chat_recent_active', work_id: 'work_recent_active' }),
      makeArchiveRecord({ turn_id: 'turn_usable', chat_id: 'chat_usable', work_id: 'work_usable' }),
      makeArchiveRecord({
        turn_id: 'turn_already_usable',
        chat_id: 'chat_already_usable',
        work_id: 'work_already_usable',
        is_work_usable_before_turn: true,
      }),
      makeArchiveRecord({ turn_id: 'turn_consult', chat_id: 'chat_consult', work_id: null }),
    ];

    const enriched = await enrichTurnArchiveRecordsForLabeling({ db: fakeDb, records: inputRecords, now });
    const byTurn = new Map(enriched.map((r) => [r.turn_id, r]));

    assert.equal(byTurn.get('turn_fb_neg')?.has_negative_feedback, true);
    assert.equal(byTurn.get('turn_fb_neg')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_fb_updated_neg')?.has_negative_feedback, true);
    assert.equal(byTurn.get('turn_fb_cleared')?.has_negative_feedback, false);
    assert.equal(byTurn.get('turn_fb_updated_pos')?.has_negative_feedback, false);

    assert.equal(byTurn.get('turn_abandoned')?.has_negative_feedback, false);
    assert.equal(byTurn.get('turn_abandoned')?.is_abandoned_session, true);
    assert.equal(byTurn.get('turn_abandoned_midturn')?.is_abandoned_session, true);
    assert.equal(byTurn.get('turn_recent_active')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_usable')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_already_usable')?.is_abandoned_session, false);
    assert.equal(byTurn.get('turn_consult')?.is_abandoned_session, false);

    // Non-finite successSampleRate must fall back to default 0.1 instead of dropping 100% of random samples
    const nanSampleDecisions = Array.from({ length: 120 }, (_, i) =>
      selectTurnForLabeling(
        makeArchiveRecord({ turn_id: `turn_nan_rate_${i}`, has_negative_feedback: false, is_abandoned_session: false }),
        { successSampleRate: Number.NaN },
      ),
    );
    const nanSelected = nanSampleDecisions.filter((d) => d.selected);
    assert.ok(nanSelected.length > 0, 'NaN successSampleRate must fall back to default 0.1 sample rate');
    assert.equal(nanSelected[0]?.sampleReason, 'random_sample');
    assert.equal(nanSelected[0]?.sampleWeight, 10);

    // 2. End-to-end HTTP POST /internal/tracking/label-turns test against cold archive on disk
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-label-turns-api-'));
    try {
      const archiveOnDisk = new TurnColdArchiveService({
        enabled: true,
        backend: new LocalFsColdArchiveBackend(path.join(tmpDir, 'tracking-cold-archive')),
      });
      // Seed turns from 30h before actual Date.now() so the route's live evaluation clock sees >24h
      const liveOld = new Date(Date.now() - 30 * 60 * 60_000);
      const liveRecent = new Date(Date.now() - 2 * 60 * 60_000);
      const liveDate = liveOld.toISOString().slice(0, 10);

      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_fb_neg',
        chatId: 'http_chat_fb_neg',
        workId: 'http_work_fb_neg',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_1',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: true,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a puzzle game',
      });
      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_abandoned',
        chatId: 'http_chat_abandoned',
        workId: 'http_work_abandoned',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_2',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a platformer game',
      });
      await archiveOnDisk.writeTurnRecord({
        turnId: 'http_turn_recent',
        chatId: 'http_chat_recent',
        workId: 'http_work_recent',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        occurredAt: liveOld.toISOString(),
        accountId: 'acct_3',
        workspaceType: 'personal',
        outcome: 'success',
        isWorkModified: true,
        isUsableAfterTurn: false,
        isWorkUsableBeforeTurn: false,
        toolSequence: ['opendesign_init'],
        attachmentKinds: [],
        userText: 'Build a racing game',
      });

      const httpDb = {
        select() {
          return {
            from(table: unknown) {
              const rows =
                table === workFeedback
                  ? [
                      {
                        turnId: 'http_turn_fb_neg',
                        action: 'rate',
                        rating: 'negative',
                        createdAt: liveOld,
                        updatedAt: liveOld,
                      },
                    ]
                  : table === trackingTurnRuns
                    ? [
                        {
                          chatId: 'http_chat_fb_neg',
                          workId: 'http_work_fb_neg',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveOld,
                          heartbeatAt: liveOld,
                          settledAt: liveOld,
                        },
                        {
                          chatId: 'http_chat_abandoned',
                          workId: 'http_work_abandoned',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveOld,
                          heartbeatAt: liveOld,
                          settledAt: liveOld,
                        },
                        {
                          chatId: 'http_chat_recent',
                          workId: 'http_work_recent',
                          isWorkUsableBeforeTurn: false,
                          status: 'settled',
                          startedAt: liveRecent,
                          heartbeatAt: liveRecent,
                          settledAt: liveRecent,
                        },
                      ]
                    : table === workUsableMilestones
                      ? [{ workId: 'http_work_fb_neg' }]
                      : [];
              return {
                where() {
                  return Object.assign(Promise.resolve(rows), {
                    orderBy() {
                      return Promise.resolve(rows);
                    },
                  });
                },
              };
            },
          };
        },
      } as unknown as Database;

      const capture = createPosthogCapture();
      const config = parseConfig({
        NODE_ENV: 'test',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        APP_DATA_DIR: tmpDir,
        APP_TRACKING_COLD_ARCHIVE_ENABLED: '1',
        AUTH_MODE: 'dev',
        SESSION_SECRET: '0'.repeat(32),
        MODEL_GATEWAY_MODE: 'mock',
        OPENDESIGN_INTERNAL_API_TOKEN: INTERNAL_TOKEN,
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
      });
      const { app, cloudTracking: apiTracking } = createApiApp({
        config,
        db: httpDb,
        storage: {} as StoragePort,
        queues: {} as ApiQueuesPort,
        eventBus: {} as ApiEventBusPort,
        authStore: new InMemoryAuthStore(),
        authCache: new InMemoryAuthCache(),
        gateway: new MockModelGateway(),
        disableWelcomeBootstrap: true,
        trackingEnv: baseTestEnv(),
        trackingOptions: { posthogFetch: capture.fetchFn },
      });

      const res = await app.request('/internal/tracking/label-turns', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': INTERNAL_TOKEN,
        },
        body: JSON.stringify({
          date: liveDate,
          labelVersion: 'v2.1',
          successSampleRate: 0.01,
          pruneExpired: false,
        }),
      });
      assert.equal(res.status, 200);
      const resJson = (await res.json()) as { ok: boolean; scanned: number; selected: number; emitted: number };
      assert.equal(resJson.ok, true);
      assert.equal(resJson.scanned, 3);
      assert.ok(resJson.selected >= 2);

      await apiTracking.shutdown({ timeoutMs: 2000 });
      const labeledByTurn = new Map(capture.events.map((e) => [String(e.properties.turn_id), e]));
      assert.equal(labeledByTurn.get('http_turn_fb_neg')?.properties.sample_reason, 'feedback_forced');
      assert.equal(labeledByTurn.get('http_turn_fb_neg')?.properties.sample_weight, 1);
      assert.equal(labeledByTurn.get('http_turn_abandoned')?.properties.sample_reason, 'abandoned_forced');
      assert.equal(labeledByTurn.get('http_turn_abandoned')?.properties.sample_weight, 1);
      assert.notEqual(labeledByTurn.get('http_turn_recent')?.properties.sample_reason, 'abandoned_forced');
      assert.equal(targetDate.length, 10);

      // JSON null body must be handled gracefully (200 OK, not 500 TypeError)
      const nullBodyRes = await app.request('/internal/tracking/label-turns', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': INTERNAL_TOKEN,
        },
        body: 'null',
      });
      assert.equal(nullBodyRes.status, 200);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it(
    'enrichTurnArchiveRecordsForLabeling queries real PostgreSQL work_feedback, tracking_turn_runs, and work_usable_milestones for feedback_forced and abandoned_forced',
    { skip: !process.env.OPENMOTION_TEST_DATABASE_URL },
    async () => {
      const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
      await runMigrations({ connectionString });
      const handle = createDbHandle({ connectionString });
      const suffix = randomUUID().slice(0, 8);
      const now = new Date('2026-12-08T12:00:00.000Z');
      const oldAt = new Date(now.getTime() - 30 * 60 * 60_000);
      const recentAt = new Date(now.getTime() - 2 * 60 * 60_000);

      const fbTurnId = `pg_turn_fb_${suffix}`;
      const clearedTurnId = `pg_turn_cleared_${suffix}`;
      const abandonedTurnId = `pg_turn_abandoned_${suffix}`;
      const usableTurnId = `pg_turn_usable_${suffix}`;
      const activeTurnId = `pg_turn_active_${suffix}`;
      const activeTurn2Id = `pg_turn_active2_${suffix}`;

      const fbChatId = `pg_chat_fb_${suffix}`;
      const clearedChatId = `pg_chat_cleared_${suffix}`;
      const abandonedChatId = `pg_chat_abandoned_${suffix}`;
      const usableChatId = `pg_chat_usable_${suffix}`;
      const activeChatId = `pg_chat_active_${suffix}`;

      const fbWorkId = `pg_work_fb_${suffix}`;
      const clearedWorkId = `pg_work_cleared_${suffix}`;
      const abandonedWorkId = `pg_work_abandoned_${suffix}`;
      const usableWorkId = `pg_work_usable_${suffix}`;
      const activeWorkId = `pg_work_active_${suffix}`;

      try {
        // Verify idx_tracking_turn_runs_chat index was created by migrations for chat_id enrichment lookup
        const idxCheck = await handle.pool.query(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'tracking_turn_runs' AND indexname = 'idx_tracking_turn_runs_chat'`,
        );
        assert.equal(idxCheck.rows.length, 1, 'idx_tracking_turn_runs_chat index must exist after migrations');

        await handle.db.insert(workFeedback).values([
          {
            feedbackId: `turn:${fbChatId}:${fbTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'turn',
            action: 'rate',
            rating: 'negative',
            hasNote: false,
            workId: fbWorkId,
            workType: 'game',
            chatId: fbChatId,
            turnId: fbTurnId,
            createdAt: oldAt,
            updatedAt: oldAt,
          },
          {
            // Newer export-scene score row referencing the same turnId must NOT clobber negative turn rating
            feedbackId: `export:${fbWorkId}:${fbTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'export',
            action: 'rate',
            rating: null,
            score: 9,
            hasNote: false,
            workId: fbWorkId,
            workType: 'game',
            chatId: fbChatId,
            turnId: fbTurnId,
            createdAt: recentAt,
            updatedAt: recentAt,
          },
          {
            feedbackId: `turn:${clearedChatId}:${clearedTurnId}`,
            latestSubmissionId: randomUUID(),
            feedbackScene: 'turn',
            action: 'clear',
            rating: 'none',
            hasNote: false,
            workId: clearedWorkId,
            workType: 'game',
            chatId: clearedChatId,
            turnId: clearedTurnId,
            createdAt: oldAt,
            updatedAt: oldAt,
          },
        ]);

        await handle.db.insert(trackingTurnRuns).values([
          {
            turnId: fbTurnId,
            chatId: fbChatId,
            workId: fbWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: clearedTurnId,
            chatId: clearedChatId,
            workId: clearedWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: abandonedTurnId,
            chatId: abandonedChatId,
            workId: abandonedWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: usableTurnId,
            chatId: usableChatId,
            workId: usableWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: activeTurnId,
            chatId: activeChatId,
            workId: activeWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 1,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: oldAt,
            heartbeatAt: oldAt,
            settledAt: oldAt,
          },
          {
            turnId: activeTurn2Id,
            chatId: activeChatId,
            workId: activeWorkId,
            workType: 'game',
            studio: 'game',
            turnIndex: 2,
            traceId: randomUUID(),
            isWorkUsableBeforeTurn: false,
            status: 'settled',
            startedAt: recentAt,
            heartbeatAt: recentAt,
            settledAt: recentAt,
          },
        ]);

        await handle.db.insert(workUsableMilestones).values([
          {
            workId: fbWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${fbWorkId}:1`,
            verification: 'playtest_passed',
            chatId: fbChatId,
            turnId: fbTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
          {
            workId: clearedWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${clearedWorkId}:1`,
            verification: 'playtest_passed',
            chatId: clearedChatId,
            turnId: clearedTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
          {
            workId: usableWorkId,
            workType: 'game',
            usableSeq: 1,
            dedupKey: `pg:${usableWorkId}:1`,
            verification: 'playtest_passed',
            chatId: usableChatId,
            turnId: usableTurnId,
            sinceCreatedMs: 1000,
            createdAt: oldAt,
          },
        ]);

        const mk = (turnId: string, chatId: string, workId: string): TurnColdArchiveRecord => ({
          turn_id: turnId,
          chat_id: chatId,
          anon_session_key: `anon_${'0'.repeat(32)}`,
          work_id: workId,
          work_type: 'game',
          studio: 'game',
          turn_index: 1,
          occurred_at: oldAt.toISOString(),
          expires_at: new Date(oldAt.getTime() + 30 * 86_400_000).toISOString(),
          workspace_type: 'personal',
          outcome: 'success',
          is_work_modified: true,
          is_usable_after_turn: false,
          is_work_usable_before_turn: false,
          tool_sequence: ['opendesign_init'],
          attachment_kinds: [],
          redacted_user_intent: 'Build a game',
          redacted_assistant_summary: 'Done',
        });

        const enriched = await enrichTurnArchiveRecordsForLabeling({
          db: handle.db,
          now,
          records: [
            mk(fbTurnId, fbChatId, fbWorkId),
            mk(clearedTurnId, clearedChatId, clearedWorkId),
            mk(abandonedTurnId, abandonedChatId, abandonedWorkId),
            mk(usableTurnId, usableChatId, usableWorkId),
            mk(activeTurnId, activeChatId, activeWorkId),
          ],
        });

        const capture = createPosthogCapture();
        const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
        await runOfflineTurnLabelingBatch({
          records: enriched,
          cloudTracking: tracking,
          labelVersion: 'v2.pg',
          successSampleRate: 0.01,
        });
        await tracking.shutdown({ timeoutMs: 2000 });

        const byTurn = new Map(capture.events.map((e) => [String(e.properties.turn_id), e]));
        assert.equal(byTurn.get(fbTurnId)?.properties.sample_reason, 'feedback_forced');
        assert.equal(byTurn.get(fbTurnId)?.properties.sample_weight, 1);
        assert.equal(byTurn.get(abandonedTurnId)?.properties.sample_reason, 'abandoned_forced');
        assert.equal(byTurn.get(abandonedTurnId)?.properties.sample_weight, 1);
        assert.notEqual(byTurn.get(clearedTurnId)?.properties.sample_reason, 'feedback_forced');
        assert.notEqual(byTurn.get(usableTurnId)?.properties.sample_reason, 'abandoned_forced');
        assert.notEqual(byTurn.get(activeTurnId)?.properties.sample_reason, 'abandoned_forced');
      } finally {
        await handle.pool.query('DELETE FROM work_feedback WHERE turn_id = ANY($1)', [
          [fbTurnId, clearedTurnId],
        ]);
        await handle.pool.query('DELETE FROM tracking_turn_runs WHERE chat_id = ANY($1)', [
          [fbChatId, clearedChatId, abandonedChatId, usableChatId, activeChatId],
        ]);
        await handle.pool.query('DELETE FROM work_usable_milestones WHERE work_id = ANY($1)', [
          [fbWorkId, clearedWorkId, usableWorkId],
        ]);
        await handle.close();
      }
    },
  );
});

describe('OpenDesign Tracking v2 — MCP Tool Attribution (#528 / #561 / #568)', () => {
  it('attributes Pilot Motion tools to motion studio, external game tools to game studio with client_app, and tracks publish-approval blocks', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const config = parseConfig({
      AUTH_MODE: 'dev',
      MODEL_GATEWAY_MODE: 'mock',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379/0',
    });
    const approvals = new PublishApprovals(new LocalPublishApprovalStore());
    const motionProjectId = randomUUID();
    const gameProjectId = randomUUID();

    const dispatcher = new McpToolDispatcher(
      config,
      {
        publishApprovals: approvals,
        catalog: {
          async getTemplate(_auth, args) {
            if (args.templateId === 'missing_template') {
              throw new CloudError('NOT_FOUND', 'Template not found', { status: 404 });
            }
            return { templateId: args.templateId };
          },
          async listTemplates() { return {}; },
          async listSkills() { return {}; },
          async getSkill() { return {}; },
        },
        projects: {
          async getProject() {
            return { projectId: motionProjectId, status: 'ready' };
          },
          async createProject() {
            return { projectId: motionProjectId, sessionId: randomUUID() };
          },
          async editProject() {
            return { projectId: motionProjectId };
          },
          async openPreview() {
            return { projectId: motionProjectId };
          },
          async manageProject() {
            return { projectId: motionProjectId };
          },
        },
        gamePublication: {
          async approvalSelection() {
            return { digest: 'digest-1', revision: 'rev-1' };
          },
          async status() {
            throw new Error('not used');
          },
          async change() {
            throw new Error('not used');
          },
        } as unknown as import('../../src/services/game-web-publish.ts').GameWebPublishService,
      },
      { cloudTracking: tracking },
    );

    const pilotAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_pilot_1',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ext-ws-pilot-1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pilot_turn',
      scopes: ['mcp:tools', 'projects:read', 'projects:write', 'exports:write'],
      pilotTurn: {
        chatId: 'chat_pilot_1',
        turnId: 'turn_pilot_1',
      },
    };

    const externalAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_ext_1',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ext-ws-ext-1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pat',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
    };

    // 1. Pilot turn calling a Kernel v2 tool on a Motion project (#561) must attribute to studio=motion and motion work_id.
    const pilotMotionRes = await dispatcher.dispatch(
      'opendesign_project_read',
      { studio: 'motion', action: 'get', projectId: motionProjectId },
      { auth: pilotAuth, supportsMcpAppsUi: false },
    );
    assert.equal(pilotMotionRes.isError, undefined);

    // 2. External game tool (#528) with clientName='claude-code' attributes to studio=game, work_type=game, client_app='claude', tool_name='file_read'.
    const fileReadDef = externalGameTools.find((t) => t.name === 'opendesign_file_read')!;
    const extReadRes = await dispatcher.dispatch(
      'opendesign_file_read',
      { studio: 'game', action: 'list', projectId: gameProjectId },
      {
        auth: externalAuth,
        clientName: 'claude-code',
        supportsMcpAppsUi: false,
        externalGame: {
          definition: fileReadDef,
          call: async () => ({ studio: 'game', projectId: gameProjectId, versionId: 'r1', files: [] }),
        },
      },
    );
    assert.equal(extReadRes.isError, undefined);

    // 3. External game opendesign_present hitting #568 publication approval gate emits tool_call_finished (failure / policy_blocked / policy)
    //    while Prometheus records outcome="ok" (expected interactive pause, not an operational error).
    resetMetricsForTests();
    const presentDef = externalGameTools.find((t) => t.name === 'opendesign_present')!;
    const blockedPresentRes = await dispatcher.dispatch(
      'opendesign_present',
      { studio: 'game', target: 'share', action: 'publish', projectId: gameProjectId, versionId: 'rev-1' },
      {
        auth: externalAuth,
        clientName: 'cursor',
        supportsMcpAppsUi: false,
        externalGame: {
          definition: presentDef,
          call: async () => ({ studio: 'game', projectId: gameProjectId }),
        },
      },
    );
    assert.equal(blockedPresentRes.isError, true);
    assert.equal(blockedPresentRes.structuredContent?.code, 'PUBLISH_APPROVAL_REQUIRED');

    // 4. Domain openmotion_assets_use web_publish hitting #568 approval gate emits tool_call_finished with game work_id and policy_blocked
    //    while Prometheus records outcome="ok".
    const blockedAssetsPublishRes = await dispatcher.dispatch(
      'openmotion_assets_use',
      {
        action: 'web_publish',
        webPublish: { targetKind: 'game', targetId: gameProjectId, command: 'publish', revision: 'rev-1' },
      },
      { auth: externalAuth, clientName: 'codex', supportsMcpAppsUi: false },
    );
    assert.equal(blockedAssetsPublishRes.isError, true);
    assert.equal(blockedAssetsPublishRes.structuredContent?.code, 'PUBLISH_APPROVAL_REQUIRED');

    const ctx = { auth: externalAuth, clientName: 'codex', supportsMcpAppsUi: false };
    const templateRead = await dispatcher.dispatch('openmotion_get_template', { templateId: 'known_template' }, ctx);
    assert.equal(templateRead.isError, undefined);
    const missingTemplate = await dispatcher.dispatch('openmotion_get_template', { templateId: 'missing_template' }, ctx);
    assert.equal(missingTemplate.isError, true);
    const gameGetDef = {
      name: 'openmotion_game_get',
      title: 'Read one game',
      description: 'Read one game',
      inputSchema: { type: 'object' as const, properties: { id: { type: 'string' as const } }, required: ['id'] },
    };
    const gameRead = await dispatcher.dispatch(gameGetDef.name, { id: 'known_game' }, {
      ...ctx,
      externalGame: {
        definition: gameGetDef as unknown as typeof externalGameTools[number],
        call: async () => ({ id: 'known_game' }),
      },
    });
    assert.equal(gameRead.isError, undefined);
    const communityDef = {
      name: 'openmotion_game_community',
      title: 'Read community post',
      description: 'Read community post',
      inputSchema: { type: 'object' as const, properties: { id: { type: 'string' as const } }, required: ['id'] },
    };
    const communityRead = await dispatcher.dispatch(communityDef.name, { id: 'community_post_slug' }, {
      ...ctx,
      externalGame: {
        definition: communityDef as unknown as typeof externalGameTools[number],
        call: async () => ({ id: 'community_post_slug' }),
      },
    });
    assert.equal(communityRead.isError, undefined);

    const metricFamilies = await metricsRegistry.getMetricsAsJSON();
    const mcpCallsFamily = metricFamilies.find((f) => f.name === 'opengame_mcp_tool_calls_total');
    assert.ok(mcpCallsFamily, 'Expected opengame_mcp_tool_calls_total metric family');
    const metricVal = (tool: string, outcome: string): number =>
      mcpCallsFamily.values.find((entry) => entry.labels.tool === tool && entry.labels.outcome === outcome)?.value ?? 0;
    assert.equal(metricVal('opendesign_present', 'ok'), 1, 'publish approval pause on opendesign_present must record Prometheus outcome=ok');
    assert.equal(metricVal('opendesign_present', 'error'), 0, 'publish approval pause on opendesign_present must not record Prometheus outcome=error');
    assert.equal(metricVal('openmotion_assets_use', 'ok'), 1, 'publish approval pause on openmotion_assets_use must record Prometheus outcome=ok');
    assert.equal(metricVal('openmotion_assets_use', 'error'), 0, 'publish approval pause on openmotion_assets_use must not record Prometheus outcome=error');

    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(capture.events.length, 8);
    const [ePilotMotion, eExtRead, eBlockedPresent, eBlockedAssets, eTemplate, eMissingTemplate, eCatalogue, eCommunity] = capture.events;

    assert.equal(ePilotMotion.event, 'tool_call_finished');
    assert.equal(ePilotMotion.properties.studio, 'motion');
    assert.equal(ePilotMotion.properties.work_type, 'motion');
    assert.equal(ePilotMotion.properties.work_id, motionProjectId);
    assert.equal(ePilotMotion.properties.caller, 'own_agent');
    assert.equal(ePilotMotion.properties.surface, 'cloud_web');
    assert.equal(ePilotMotion.properties.outcome, 'success');

    assert.equal(eExtRead.event, 'tool_call_finished');
    assert.equal(eExtRead.properties.studio, 'game');
    assert.equal(eExtRead.properties.work_type, 'game');
    assert.equal(eExtRead.properties.work_id, gameProjectId);
    assert.equal(eExtRead.properties.tool_name, 'file_read');
    assert.equal(eExtRead.properties.caller, 'external_client');
    assert.equal(eExtRead.properties.client_app, 'claude');
    assert.equal(eExtRead.properties.surface, 'external_mcp');
    assert.equal(eExtRead.properties.outcome, 'success');

    assert.equal(eBlockedPresent.event, 'tool_call_finished');
    assert.equal(eBlockedPresent.properties.studio, 'game');
    assert.equal(eBlockedPresent.properties.work_type, 'game');
    assert.equal(eBlockedPresent.properties.work_id, gameProjectId);
    assert.equal(eBlockedPresent.properties.tool_name, 'web_publish');
    assert.equal(eBlockedPresent.properties.client_app, 'cursor');
    assert.equal(eBlockedPresent.properties.outcome, 'failure');
    assert.equal(eBlockedPresent.properties.failure_code, 'policy_blocked');
    assert.equal(eBlockedPresent.properties.failure_category, 'policy');

    assert.equal(eBlockedAssets.event, 'tool_call_finished');
    assert.equal(eBlockedAssets.properties.studio, 'game');
    assert.equal(eBlockedAssets.properties.work_type, 'game');
    assert.equal(eBlockedAssets.properties.work_id, gameProjectId);
    assert.equal(eBlockedAssets.properties.client_app, 'codex');
    assert.equal(eBlockedAssets.properties.outcome, 'failure');
    assert.equal(eBlockedAssets.properties.failure_code, 'policy_blocked');
    assert.equal(eBlockedAssets.properties.failure_category, 'policy');
    assert.equal(eTemplate.properties.work_id, 'known_template');
    assert.equal(eMissingTemplate.properties.work_id, 'missing_template');
    assert.equal(eMissingTemplate.properties.failure_code, 'not_found');
    assert.equal(eMissingTemplate.properties.failure_category, 'user');
    assert.equal(eCatalogue.properties.work_id, 'known_game');
    assert.equal(eCommunity.properties.work_id, undefined);

    // Verify normalizeToolName covers #528 / #561 / domain tools cleanly.
    assert.equal(normalizeToolName('opendesign_file_read'), 'file_read');
    assert.equal(normalizeToolName('opendesign_file_write'), 'file_write');
    assert.equal(normalizeToolName('opendesign_present'), 'browser_preview');
    assert.equal(normalizeToolName('openmotion_media_use'), 'media_generate');
    assert.equal(normalizeToolName('openmotion_game_customize'), 'opendesign_studio_action');
    assert.equal(normalizeToolName('openmotion_game_wechat'), 'web_publish');
    assert.equal(normalizeToolName('openmotion_game_community'), 'opendesign_search');
    assert.equal(normalizeToolName('openmotion_get_skill'), 'opendesign_templates');
  });

  it('Fix 1: deployment manifests wire APP_TRACKING_ENV and tracking governance vars safely while keeping worker-render isolated', async () => {
    const configmap = await readFile(path.resolve('deploy/k8s/configmap.yaml'), 'utf8');
    const secretExample = await readFile(path.resolve('deploy/k8s/secret.example.yaml'), 'utf8');
    const apiDeploy = await readFile(path.resolve('deploy/k8s/api-deployment.yaml'), 'utf8');
    const mediaDeploy = await readFile(path.resolve('deploy/k8s/worker-media-deployment.yaml'), 'utf8');
    const renderDeploy = await readFile(path.resolve('deploy/k8s/worker-render-deployment.yaml'), 'utf8');
    const compose = await readFile(path.resolve('deploy/docker-compose.services.yml'), 'utf8');
    const envExample = await readFile(path.resolve('deploy/services.env.example'), 'utf8');

    const sharedConfigKeys = [
      'APP_TRACKING_ENV',
      'APP_TRACKING_PROD_HOSTS',
      'APP_TRACKING_TEST_RUN_ID',
      'APP_TRACKING_INTERNAL_ACCOUNTS',
      'APP_TRACKING_INTERNAL_DEVICES',
      'APP_TRACKING_INTERNAL_EMAIL_DOMAINS',
      'APP_COMMIT',
    ];
    for (const key of [...sharedConfigKeys, 'APP_TRACKING_COLD_ARCHIVE_ENABLED']) {
      assert.match(configmap, new RegExp(`${key}:`), `configmap.yaml must define ${key}`);
      assert.match(apiDeploy, new RegExp(`name: ${key}`), `api-deployment.yaml must wire ${key}`);
      assert.match(compose, new RegExp(`${key}:`), `docker-compose.services.yml must wire ${key}`);
      assert.match(envExample, new RegExp(`^${key}=`, 'm'), `services.env.example must define ${key}`);
    }
    for (const key of sharedConfigKeys) {
      assert.match(mediaDeploy, new RegExp(`name: ${key}`), `worker-media-deployment.yaml must wire ${key}`);
      assert.match(renderDeploy, new RegExp(`name: ${key}`), `worker-render-deployment.yaml must wire ${key}`);
      const composeMatches = compose.match(new RegExp(`^\\s+${key}:`, 'gm')) ?? [];
      assert.equal(composeMatches.length, 3, `docker-compose.services.yml must wire ${key} on api, worker-media, and worker-render`);
    }
    for (const secretKey of ['APP_TRACKING_PROD_API_KEY', 'APP_TRACKING_NONPROD_API_KEY']) {
      assert.match(secretExample, new RegExp(`${secretKey}:`), `secret.example.yaml must define ${secretKey}`);
      assert.match(apiDeploy, new RegExp(`name: ${secretKey}`), `api-deployment.yaml must wire ${secretKey}`);
      assert.match(mediaDeploy, new RegExp(`name: ${secretKey}`), `worker-media-deployment.yaml must wire ${secretKey}`);
      assert.match(renderDeploy, new RegExp(`name: ${secretKey}`), `worker-render-deployment.yaml must wire ${secretKey}`);
      assert.match(envExample, new RegExp(`^${secretKey}=`, 'm'), `services.env.example must define ${secretKey}`);
      const composeSecretMatches = compose.match(new RegExp(`^\\s+${secretKey}:`, 'gm')) ?? [];
      assert.equal(composeSecretMatches.length, 3, `docker-compose.services.yml must wire ${secretKey} on api, worker-media, and worker-render`);
    }
    assert.match(secretExample, /OPENGAME_INTERNAL_API_TOKEN:/);
    assert.match(apiDeploy, /name: OPENGAME_INTERNAL_API_TOKEN/);
    assert.match(apiDeploy, /name: OPENDESIGN_INTERNAL_API_TOKEN/);
    assert.match(mediaDeploy, /name: OPENDESIGN_INTERNAL_API_TOKEN/);
    assert.doesNotMatch(mediaDeploy, /name: OPENGAME_INTERNAL_API_TOKEN/, 'worker-media does not need OPENGAME_INTERNAL_API_TOKEN');
    assert.doesNotMatch(renderDeploy, /name: OPENDESIGN_/, 'worker-render must never receive OPENDESIGN_* secrets');
    assert.doesNotMatch(renderDeploy, /name: OPENGAME_INTERNAL_API_TOKEN/, 'worker-render must never receive OPENGAME_INTERNAL_API_TOKEN');
    assert.match(envExample, /^OPENGAME_INTERNAL_API_TOKEN=/m);
    const composeRenderSection = compose.slice(compose.indexOf('  worker-render:'));
    assert.doesNotMatch(
      composeRenderSection,
      /^\s+(?:OPENDESIGN_|OPENGAME_INTERNAL_API_TOKEN)/m,
      'compose worker-render must never receive internal API secrets',
    );
    const composeInternalMatches = compose.match(/^\s+OPENGAME_INTERNAL_API_TOKEN:/gm) ?? [];
    assert.equal(composeInternalMatches.length, 1, 'docker-compose.services.yml must wire OPENGAME_INTERNAL_API_TOKEN on api only');
    assert.match(envExample, /^APP_TRACKING_ENV=development$/m);
    assert.doesNotMatch(
      compose,
      /APP_TRACKING_ENV:\s*\$\{APP_TRACKING_ENV:-development\}/,
      'docker-compose.services.yml must not silently default APP_TRACKING_ENV to development',
    );
    const composeEnvMatches = compose.match(/APP_TRACKING_ENV:\s*\$\{APP_TRACKING_ENV:-\}/g) ?? [];
    assert.equal(composeEnvMatches.length, 3, 'api, worker-media, and worker-render must pass APP_TRACKING_ENV with empty fallback');

    // Base configmap values with tracking disabled must pass parseConfig() without crashing.
    const baseProdEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/api/auth',
      OIDC_CLIENT_ID: 'openmotion-web',
      SESSION_SECRET: 's'.repeat(32),
      MODEL_GATEWAY_MODE: 'opendesign',
      OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
      APP_TRACKING_ENABLED: '0',
      APP_TRACKING_ENV: '',
      APP_POSTHOG_TOKEN: '',
    };
    assert.doesNotThrow(() => parseConfig(baseProdEnv));

    // Enabling a sink in production without APP_TRACKING_ENV infers from APP_PUBLIC_ORIGIN (no startup crash).
    const activeSinkInferredProd: NodeJS.ProcessEnv = {
      ...baseProdEnv,
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      APP_TRACERT_SPM_A: 'a1234',
      APP_TRACKING_ENV: '',
    };
    assert.doesNotThrow(() => parseConfig(activeSinkInferredProd));
    const inferredProdTracking = createCloudTracking('1.0.0', activeSinkInferredProd);
    assert.equal(inferredProdTracking.isEnabled(), true);
    assert.equal(inferredProdTracking.env(), 'production');

    // Test origin without APP_TRACKING_ENV infers test cleanly.
    const activeSinkInferredTest: NodeJS.ProcessEnv = {
      ...activeSinkInferredProd,
      APP_PUBLIC_ORIGIN: 'https://test.opengame.example.test',
    };
    assert.doesNotThrow(() => parseConfig(activeSinkInferredTest));
    const inferredTestTracking = createCloudTracking('1.0.0', activeSinkInferredTest, {
      onInferredTestOrigin: () => {},
    });
    assert.equal(inferredTestTracking.isEnabled(), true);
    assert.equal(inferredTestTracking.env(), 'test');

    // Loopback, non-HTTPS, and placeholder origins fail closed unless APP_TRACKING_ENV is explicit.
    for (const ambiguousOrigin of [
      'http://127.0.0.1:4173',
      'http://apps.open-design.ai',
      'https://motion.example.com',
    ]) {
      const ambiguousEnv: NodeJS.ProcessEnv = { ...activeSinkInferredProd, APP_PUBLIC_ORIGIN: ambiguousOrigin };
      assert.throws(() => parseConfig(ambiguousEnv), /Missing APP_TRACKING_ENV/, ambiguousOrigin);
    }
    assert.doesNotThrow(() =>
      parseConfig({ ...activeSinkInferredProd, APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173', APP_TRACKING_ENV: 'development' }),
    );
    assert.doesNotThrow(() =>
      parseConfig({ ...activeSinkInferredProd, APP_PUBLIC_ORIGIN: 'https://motion.example.com', APP_TRACKING_ENV: 'test' }),
    );

    // Enabling a sink in production with NO APP_TRACKING_ENV and NO APP_PUBLIC_ORIGIN still fails closed.
    const activeSinkMissingAllEnvSignals: NodeJS.ProcessEnv = {
      ...activeSinkInferredProd,
      APP_PUBLIC_ORIGIN: undefined,
    };
    assert.throws(() => parseConfig(activeSinkMissingAllEnvSignals), /Missing APP_TRACKING_ENV/);

    // Emergency kill switches (APP_TELEMETRY=0 or DO_NOT_TRACK=1) and disabled tracking bypass key-isolation checks cleanly at boot.
    assert.doesNotThrow(() => parseConfig({ ...activeSinkMissingAllEnvSignals, APP_TELEMETRY: '0' }));
    assert.doesNotThrow(() => parseConfig({ ...activeSinkMissingAllEnvSignals, DO_NOT_TRACK: '1' }));
    const mismatchedKeyEnv: NodeJS.ProcessEnv = {
      ...activeSinkInferredProd,
      APP_POSTHOG_TOKEN: 'phc_nonprod_key',
      APP_TRACKING_PROD_API_KEY: 'phc_prod_key',
      APP_TRACKING_NONPROD_API_KEY: 'phc_nonprod_key',
    };
    assert.throws(() => parseConfig(mismatchedKeyEnv), /Tracking key isolation violation/);
    assert.doesNotThrow(() => parseConfig({ ...mismatchedKeyEnv, APP_TELEMETRY: '0' }));
    assert.doesNotThrow(() => parseConfig({ ...mismatchedKeyEnv, DO_NOT_TRACK: '1' }));
    assert.doesNotThrow(() =>
      parseConfig({ ...mismatchedKeyEnv, APP_TRACKING_ENABLED: '0', APP_TRACERT_SPM_A: '' }),
    );
    // Tracert-only with APP_TRACKING_ENABLED=0 must not trip PostHog activeApiKey mismatch.
    assert.doesNotThrow(() =>
      parseConfig({ ...mismatchedKeyEnv, APP_TRACKING_ENABLED: '0', APP_TRACERT_SPM_A: 'a1234' }),
    );

    // Explicitly invalid APP_TRACKING_ENV still fails closed even under emergency opt-out.
    assert.throws(
      () => parseConfig({ ...activeSinkMissingAllEnvSignals, APP_TELEMETRY: '0', APP_TRACKING_ENV: 'staging' }),
      /Unregistered APP_TRACKING_ENV/,
    );

    // Setting APP_TRACKING_ENV=production allows startup cleanly.
    const parsedProd = parseConfig({
      ...baseProdEnv,
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: ['phc', 'testtoken123456'].join('_'),
      APP_TRACKING_ENV: 'production',
    });
    assert.equal(parsedProd.APP_TRACKING_ENV, 'production');
  });

  it('Fix 3: public share page stays 200 OK when getShareTrackingMeta throws 503, and onTurnStarted never blocks chat hot path', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const slug = randomUUID();
    const rawHtml = Buffer.from('<!doctype html><html><body><h1>Playable Game</h1></body></html>');

    const routes = publicPreviewRoutes(
      'game',
      {
        origin: 'https://share.open-design.ai',
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta() {
          throw new CloudError('SERVICE_UNAVAILABLE', 'Database temporarily unavailable', { status: 503 });
        },
      },
      'https://app.open-design.ai',
      { cloudTracking },
    );

    const app = new Hono();
    app.route('/share/game', routes);
    const res = await app.request(`/share/game/${slug}/index.html`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), rawHtml.toString('utf8'));
    await cloudTracking.shutdown({ timeoutMs: 2000 });

    // onTurnStarted when tracking is disabled performs ZERO DB calls.
    let disabledDbCalls = 0;
    const countingDb = {
      select() {
        disabledDbCalls += 1;
        throw new Error('select must not run when tracking is disabled');
      },
      insert() {
        disabledDbCalls += 1;
        throw new Error('insert must not run when tracking is disabled');
      },
    } as unknown as Database;

    const baseCfg = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const disabledApp = createApiApp({
      config: baseCfg,
      db: countingDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: { NODE_ENV: 'test', APP_TRACKING_ENABLED: '0' },
    });
    const disabledRes = await disabledApp.cloudTrackingHooks.onTurnStarted(
      {
        accountId: 'acct_off',
        externalWorkspaceId: 'ws_off',
        workspaceType: 'personal',
      },
      {
        turnId: 'turn_off_1',
        chatId: 'chat_off_1',
        workId: 'work_off_1',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        attachmentCount: 0,
        attachmentKinds: [],
        traceId: 'trace_off_1',
      },
    );
    assert.deepEqual(disabledRes, { isWorkUsableBeforeTurn: false });
    assert.equal(disabledDbCalls, 0);

    // onTurnStarted when enabled bounds isWorkUsable lookup (150ms fallback) and fires-and-forgets INSERT.
    let insertStarted = false;
    const slowDb = {
      select() {
        return {
          from() {
            return {
              where() {
                return {
                  limit() {
                    return new Promise(() => {
                      // Intentionally never settles to verify timeout guard.
                    });
                  },
                };
              },
            };
          },
        };
      },
      insert() {
        insertStarted = true;
        return {
          values() {
            return {
              onConflictDoNothing() {
                return new Promise(() => {
                  // Intentionally never settles to verify non-blocking fire-and-forget.
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    const enabledCapture = createPosthogCapture();
    const enabledApp = createApiApp({
      config: baseCfg,
      db: slowDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: enabledCapture.fetchFn },
    });

    const t0 = Date.now();
    const fastRes = await enabledApp.cloudTrackingHooks.onTurnStarted(
      {
        accountId: 'acct_fast',
        externalWorkspaceId: 'ws_fast',
        workspaceType: 'personal',
      },
      {
        turnId: 'turn_fast_1',
        chatId: 'chat_fast_1',
        workId: 'work_fast_1',
        workType: 'game',
        studio: 'game',
        turnIndex: 1,
        attachmentCount: 0,
        attachmentKinds: [],
        traceId: 'trace_fast_1',
      },
    );
    const elapsedMs = Date.now() - t0;
    assert.deepEqual(fastRes, { isWorkUsableBeforeTurn: false });
    assert.equal(insertStarted, true);
    assert.ok(elapsedMs < 600, `onTurnStarted should return promptly after timeout guard (took ${elapsedMs}ms)`);
    await enabledApp.cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('Fix 4: POST /motion-api/feedback enforces owner authorization (403 on cross-account overwrite) and fails closed on DB error', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const userA = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_fb_a',
      appUserId: 'acct_fb_a',
      email: 'a@example.test',
      displayName: 'User A',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_fb_a',
      workspaceName: 'A Personal',
      role: 'owner',
    });
    const userB = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_fb_b',
      appUserId: 'acct_fb_b',
      email: 'b@example.test',
      displayName: 'User B',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_fb_b',
      workspaceName: 'B Personal',
      role: 'owner',
    });
    const sessionA = await createBrowserSession(store, { userId: userA.user.id, workspaceId: userA.workspace.id });
    const sessionB = await createBrowserSession(store, { userId: userB.user.id, workspaceId: userB.workspace.id });

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/api/auth',
      OIDC_CLIENT_ID: 'openmotion-web',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const rowsByFeedbackId = new Map<string, Record<string, unknown>>();
    let failNextWrite = false;
    const fakeDb = {
      insert() {
        return {
          values(row: Record<string, unknown>) {
            return {
              onConflictDoUpdate(opts: { set: Record<string, unknown> }) {
                return {
                  async returning() {
                    if (failNextWrite) {
                      throw new Error('PG connection reset');
                    }
                    const id = String(row.feedbackId);
                    const existing = rowsByFeedbackId.get(id);
                    if (existing) {
                      if (existing.accountId !== row.accountId) {
                        return [];
                      }
                      const updated = { ...existing, ...opts.set };
                      rowsByFeedbackId.set(id, updated);
                      return [{ feedbackId: id }];
                    }
                    rowsByFeedbackId.set(id, row);
                    return [{ feedbackId: id }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const { app, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    // 1. User A writes feedback with explicit feedbackId.
    const resA = await app.request('/motion-api/feedback', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${sessionA.token}`,
      },
      body: JSON.stringify({
        feedbackId: 'fb_target_1',
        feedbackScene: 'turn',
        action: 'rate',
        rating: 'positive',
        chatId: 'chat_1',
        turnId: 'turn_1',
        note: 'User A private note',
      }),
    });
    assert.equal(resA.status, 201);

    // 2. User B attempts to overwrite User A's feedbackId -> HTTP 403 Forbidden, row untouched, 0 events emitted.
    const resB = await app.request('/motion-api/feedback', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${sessionB.token}`,
      },
      body: JSON.stringify({
        feedbackId: 'fb_target_1',
        feedbackScene: 'turn',
        action: 'update',
        rating: 'negative',
        chatId: 'chat_1',
        turnId: 'turn_1',
        note: 'Attacker overwrite',
      }),
    });
    assert.equal(resB.status, 403);
    assert.equal(rowsByFeedbackId.get('fb_target_1')?.accountId, 'acct_fb_a');
    assert.equal(rowsByFeedbackId.get('fb_target_1')?.rating, 'positive');
    assert.equal(rowsByFeedbackId.get('fb_target_1')?.note, 'User A private note');

    // 3. DB write failure returns HTTP 500 and emits 0 feedback_submitted events.
    failNextWrite = true;
    const resDbFail = await app.request('/motion-api/feedback', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${sessionB.token}`,
      },
      body: JSON.stringify({
        feedbackScene: 'work',
        action: 'rate',
        rating: 'positive',
        workId: 'work_db_fail_1',
      }),
    });
    assert.equal(resDbFail.status, 500);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1, 'Only User A succeeded; 403 and 500 must emit 0 events');
    assert.equal(capture.events[0]!.properties.account_id, 'acct_fb_a');
  });

  it('uses the cloud web surface for One Tap while login and exchange respect DNT and Sec-GPC', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const AMR_ONE_TAP_URL = 'http://amr-api.internal:18080';
    const ONE_TAP_TOKEN = 'onetap-internal-secret-token';
    const historicalDeviceId = '44444444-4444-4444-8444-444444444444';
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const oidc = new OidcService(
      {
        issuer: 'https://amr-api.open-design.ai/api/auth',
        clientId: 'openmotion-web',
        clientSecret: 'client-secret-test',
        callbackUrl: `${PUBLIC_ORIGIN}/auth/callback`,
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        fetcher: async () =>
          Response.json({
            issuer: 'https://amr-api.open-design.ai/api/auth',
            authorization_endpoint: 'https://amr-api.open-design.ai/api/auth/oauth2/authorize',
            token_endpoint: 'https://amr-api.open-design.ai/api/auth/oauth2/token',
            jwks_uri: 'https://amr-api.open-design.ai/api/auth/jwks',
          }),
      },
      cache,
    );

    const exchangeRequests: Array<{ headers: Headers; body: Record<string, unknown> }> = [];
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://amr-api.open-design.ai',
      internalToken: 'amr-internal-token',
      oneTapApiUrl: AMR_ONE_TAP_URL,
      oneTapInternalToken: ONE_TAP_TOKEN,
      cache,
      fetcher: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        if (url.endsWith('/one-tap/challenge')) {
          return Response.json({
            challengeId: 'otc_dnt_1',
            nonce: 'nonce_dnt_1',
            clientId: 'gid-dnt',
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          });
        }
        if (url.endsWith('/one-tap/exchange')) {
          exchangeRequests.push({ headers, body });
          return Response.json({
            ok: true,
            authUserId: 'ba_dnt_1',
            appUserId: 'acct_dnt_1',
            email: 'dnt@example.test',
            name: 'DNT User',
            isNewUser: false,
            planTier: 'free',
          });
        }
        if (url.includes('/api/internal/identity/ba_dnt_1')) {
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'ba_dnt_1',
            appUserId: 'acct_dnt_1',
            email: 'dnt@example.test',
            name: 'DNT User',
            workspace: {
              workspaceId: 'ws_amr_dnt_1',
              workspaceName: 'DNT Personal',
              workspaceType: 'personal',
              workspaceMemberId: 'wm_dnt_1',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        return Response.json({ error: 'unexpected' }, { status: 404 });
      },
    });

    const authApp = createAuthRoutes({
      config: parseConfig({
        NODE_ENV: 'test',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
        AUTH_MODE: 'oidc',
        OIDC_ISSUER: 'https://amr-api.open-design.ai/api/auth',
        OIDC_CLIENT_ID: 'openmotion-web',
        SESSION_SECRET: 's'.repeat(32),
        MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
      }),
      store,
      cache,
      oidc,
      amrIdentity,
    });

    // /auth/login with DNT: 1 or Sec-GPC: 1 must NOT forward historical od_device_id cookie.
    for (const privacyHeader of [
      ['dnt', '1'],
      ['sec-gpc', '1'],
    ] as const) {
      const loginRes = await authApp.request('/auth/login?returnTo=/', {
        headers: {
          Cookie: `od_device_id=${historicalDeviceId}`,
          [privacyHeader[0]]: privacyHeader[1],
        },
      });
      assert.equal(loginRes.status, 302);
      const location = new URL(loginRes.headers.get('location')!);
      assert.equal(location.searchParams.get('device_id'), null);
    }

    // With Sec-GPC, One Tap still uses the cloud web surface and omits the device identifier.
    const { challengeId, challengeCookie } = await requestOneTapChallenge(authApp, PUBLIC_ORIGIN);
    assert.equal(challengeId, 'otc_dnt_1');
    const exRes = await authApp.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        'sec-gpc': '1',
        Cookie: `${challengeCookie}; od_device_id=${historicalDeviceId}`,
      },
      body: JSON.stringify({
        challengeId,
        idToken: 'fake-id-token',
        attribution: { deviceId: historicalDeviceId, hookId: 'onetap_prompt' },
      }),
    });
    assert.equal(exRes.status, 200);
    assert.equal(exchangeRequests.length, 1);
    const exReq = exchangeRequests[0]!;
    assert.equal(exReq.body.surface, 'motion_web');
    assert.equal(exReq.headers.get('x-od-surface'), 'cloud_web');
    assert.equal(exReq.headers.get('x-od-device-id'), null);
    assert.equal((exReq.body.attribution as Record<string, unknown> | undefined)?.deviceId, undefined);
  });

  it('Fix 6: didPlaytestClientsPass inspects assertions array elements and since_created_ms handles 60-day bigint values', async () => {
    assert.equal(
      didPlaytestClientsPass([
        {
          assertions: [
            { name: 'boot', passed: true },
            { name: 'selfTest_win', passed: false },
          ],
          consoleErrors: [],
        },
      ]),
      false,
      'a failed assertion item inside the assertions array must NOT mark the work usable',
    );
    assert.equal(
      didPlaytestClientsPass([
        {
          assertions: [{ name: 'boot', passed: true }],
          consoleErrors: ['Uncaught TypeError'],
        },
      ]),
      false,
    );
    assert.equal(
      didPlaytestClientsPass([
        {
          assertions: [
            { name: 'boot', passed: true },
            { name: 'selfTest_win', passed: true },
          ],
          consoleErrors: [],
        },
      ]),
      true,
    );

    // 60-day-old work exceeds PG int4 max (2,147,483,647 ms -> 24.86 days).
    const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;
    assert.ok(sixtyDaysMs > 2_147_483_647);
    const createdAt = new Date('2026-10-01T00:00:00.000Z');
    const usableAt = new Date(createdAt.getTime() + sixtyDaysMs);
    const milestones = new WorkUsableMilestoneService();
    await milestones.recordWorkCreated({
      workId: 'work_60d_old',
      workType: 'game',
      studio: 'game',
      createMode: 'brief',
      createdAt,
    });
    const res = await milestones.recordUsableReached({
      workId: 'work_60d_old',
      workType: 'game',
      dedupKey: 'playtest:60d',
      verification: 'playtest_passed',
      now: usableAt,
    });
    assert.equal(res.inserted, true);
    assert.equal(res.sinceCreatedMs, sixtyDaysMs);

    // Verify SQL migration and Drizzle schema use bigint for since_created_ms.
    const migrationSql = await readFile(path.resolve('src/db/migrations/0018_tracking_v2.sql'), 'utf8');
    assert.match(migrationSql, /"since_created_ms"\s+bigint\s+DEFAULT\s+0\s+NOT\s+NULL/i);
    assert.equal(workUsableMilestones.sinceCreatedMs.getSQLType(), 'bigint');

    // Verify emitted work_usable_reached event passes full v2 validation with 60-day ms value.
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const accepted = tracking.trackWorkUsableReached(
      {
        accountId: 'acct_60d',
        workspaceId: 'ws_60d',
        workspaceType: 'personal',
        studio: 'game',
        workType: 'game',
        surface: 'cloud_web',
      },
      {
        work_id: 'work_60d_old',
        usable_seq: 1,
        verification: 'playtest_passed',
        since_created_ms: sixtyDaysMs,
      },
    );
    assert.equal(accepted, true);
    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events[0]!.properties.since_created_ms, sixtyDaysMs);
  });

  it('Fix 7: Pilot turn_id matches canonically across tool/turn events and media resume/retry_save increments persisted attempt_no', async () => {
    // 7a. Canonical Pilot turn_id alignment (matches pilotInputRequestId(chatId, requestId))
    const chatId = 'sa-chat-pilot-1';
    const requestId = 'req-pilot-1';
    const pilotReqId = `og-turn:${chatId}:${requestId}`;
    assert.equal(canonicalV2TurnId(pilotReqId), pilotReqId);
    const overlongReqId = `og-turn:${chatId}:${'r'.repeat(130)}`;
    const hashedTurnId = canonicalV2TurnId(overlongReqId);
    assert.ok(hashedTurnId && hashedTurnId.length <= 128);
    assert.equal(canonicalV2TurnId(overlongReqId), hashedTurnId);

    // 7b. Media failure (attempt 1) -> resumeJob (persists attemptNo=2) -> worker success (attempt 2) emits BOTH events!
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_media_retry',
      appUserId: 'acct_media_retry',
      email: 'media@example.test',
      displayName: 'Media Creator',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_media_retry',
      workspaceName: 'Personal',
      role: 'owner',
    });

    const jobId = randomUUID();
    const workspaceId = projected.workspace.id;
    let storedJob: Record<string, unknown> = {
      id: jobId,
      workspaceId,
      projectId: null,
      kind: 'media_generate',
      state: 'queued',
      stage: 'queued',
      progress: 0,
      versionId: null,
      revision: null,
      workId: null,
      requestId: 'req-media-retry-1',
      idempotencyKey: 'req-media-retry-1',
      requestHash: 'a'.repeat(64),
      inputPayload: {
        modality: 'image',
        mode: 'text-to-image',
        modelId: 'seedream-5.5',
        modelProvider: 'opendesign_gateway',
        billingRoute: 'platform',
        attemptNo: 1,
        caller: 'user',
        studio: 'motion',
        workType: 'none',
        prompt: 'sunset mountain',
        parameters: {},
        assetName: 'Sunset',
        references: [],
        accountId: 'acct_media_retry',
        externalWorkspaceId: 'ws_ext_media_retry',
        workspaceType: 'personal',
      },
      resultJson: null,
      remoteId: 'remote-task-1',
      remoteTerminal: false,
      savePending: false,
      failureStage: null,
      errorCode: null,
      errorMessage: null,
      workerId: null,
      claimToken: null,
      deadlineAt: null,
      startedAt: null,
      terminalAt: null,
      deletedAt: null,
      createdAt: new Date('2026-12-08T10:00:00.000Z'),
      updatedAt: new Date('2026-12-08T10:00:00.000Z'),
    };

    const fakeMediaDb = {
      select() {
        return {
          from(table: unknown) {
            return {
              where() {
                const rows =
                  table === workspaces
                    ? [{ id: workspaceId, externalWorkspaceId: 'ws_ext_media_retry', workspaceType: 'personal' }]
                    : table === jobs
                      ? [storedJob]
                      : [];
                return Object.assign(Promise.resolve(rows), {
                  limit() {
                    return Promise.resolve(rows);
                  },
                  for() {
                    return {
                      limit() {
                        return Promise.resolve(rows);
                      },
                    };
                  },
                });
              },
            };
          },
        };
      },
      insert() {
        return {
          values() {
            return Promise.resolve([]);
          },
        };
      },
      update(table: unknown) {
        return {
          set(patch: Record<string, unknown>) {
            return {
              where() {
                if (table === jobs) {
                  const merged: Record<string, unknown> = { ...storedJob };
                  for (const [k, v] of Object.entries(patch)) {
                    if (v && typeof v === 'object' && 'queryChunks' in (v as Record<string, unknown>)) {
                      merged[k] = new Date();
                    } else {
                      merged[k] = v;
                    }
                  }
                  storedJob = merged;
                  return Object.assign(Promise.resolve([storedJob]), {
                    returning() {
                      return Promise.resolve([storedJob]);
                    },
                  });
                }
                return Object.assign(Promise.resolve([]), {
                  returning() {
                    return Promise.resolve([]);
                  },
                });
              },
            };
          },
        };
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        return fn(fakeMediaDb);
      },
    } as unknown as Database;

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const { services, cloudTracking } = createApiApp({
      config,
      db: fakeMediaDb,
      storage: {} as StoragePort,
      queues: {
        enqueueMediaGenerate: async () => ({ id: 'q-1' }),
        enqueueRenderExport: async () => ({ id: 'q-2' }),
        renderExport: { getJob: async () => null },
      } as unknown as ApiQueuesPort,
      eventBus: {
        publish: async () => {},
        subscribe: async () => async () => {},
      } as unknown as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const mediaAuth: AuthContext = {
      userId: projected.user.id,
      appUserId: 'acct_media_retry',
      workspaceId,
      externalWorkspaceId: 'ws_ext_media_retry',
      workspaceType: 'personal',
      role: 'owner',
      authMode: 'dev',
      authMethod: 'session_cookie',
      scopes: ['projects:read', 'projects:write', 'assets:write'],
    };

    // Attempt 1 fails in media worker (upstream poll failure) while keeping remoteId active.
    const logger = createLogger({ level: 'error' });
    await assert.rejects(
      () =>
        processMediaGenerateJob(
          {
            db: fakeMediaDb,
            storage: {} as StoragePort,
            eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            logger,
            workerId: 'worker-media-1',
            cloudTracking,
            pollIntervalMs: 1,
            maxPollMs: 50,
            gateway: {
              providerId: 'opendesign',
              async listMediaModels() {
                return [];
              },
              async uploadReference() {
                return { remoteAssetId: 'ref-1' };
              },
              async submitTask() {
                return { remoteTaskId: 'remote-task-1' };
              },
              async pollTask() {
                return {
                  remoteTaskId: 'remote-task-1',
                  status: 'failed',
                  error: { code: 'UPSTREAM_TIMEOUT', message: 'Upstream timed out', retryable: true },
                };
              },
              async downloadOutput() {
                throw new Error('not called');
              },
            },
          },
          'generate_media',
          { jobId, workspaceId },
        ),
      /Upstream timed out/,
    );
    assert.equal(storedJob.state, 'failed');
    storedJob.remoteTerminal = false;

    // Resume job via API -> persists incremented attemptNo = 2 in jobs.inputPayload.
    await services.mediaJobs.resumeJob(mediaAuth, jobId, 'resume-req-1');
    assert.equal((storedJob.inputPayload as Record<string, unknown>).attemptNo, 2);
    assert.equal(storedJob.state, 'queued');

    // Attempt 2 runs on the real media worker via resume_generation and succeeds with attempt_no = 2!
    const tmpMediaDir = await mkdtemp(path.join(os.tmpdir(), 'od-media-retry-'));
    try {
      const resumeResult = await processMediaGenerateJob(
        {
          db: fakeMediaDb,
          storage: {} as StoragePort,
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
          logger,
          workerId: 'worker-media-1',
          cloudTracking,
          pollIntervalMs: 1,
          maxPollMs: 50,
          tmpBaseDir: tmpMediaDir,
          probeMedia: async () => ({
            modality: 'image',
            mimeType: 'image/png',
            extension: 'png',
            sizeBytes: 12,
            width: 512,
            height: 512,
          }),
          generateThumbnailBuffer: async () => null,
          library: {
            async put() {
              return { projectId: randomUUID(), path: 'assets/generated.png', revision: 'rev-1', size: 12 };
            },
            async remove() {},
          } as never,
          gateway: {
            providerId: 'opendesign',
            async listMediaModels() {
              return [];
            },
            async uploadReference() {
              return { remoteAssetId: 'ref-1' };
            },
            async submitTask() {
              throw new Error('resume_generation must not re-submit');
            },
            async pollTask() {
              return {
                remoteTaskId: 'remote-task-1',
                status: 'succeeded',
                outputs: [{ inlineBytes: Buffer.from('fake-png-bin'), mimeType: 'image/png' }],
              };
            },
            async downloadOutput() {
              throw new Error('inlineBytes used');
            },
          },
        },
        'resume_generation',
        { jobId, workspaceId, remoteId: 'remote-task-1' },
      );
      assert.equal(resumeResult.state, 'completed');
    } finally {
      await rm(tmpMediaDir, { recursive: true, force: true });
    }

    // Also verify retry_save increments persisted attemptNo to 3, and cancelling while queued emits attempt_no = 3 cancelled.
    storedJob.state = 'failed';
    storedJob.savePending = true;
    await (
      services.mediaJobs as unknown as {
        handleMediaAction: (auth: AuthContext, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
      }
    ).handleMediaAction(mediaAuth, {
      action: 'retry_save',
      jobId,
      requestId: 'retry-save-req-1',
    });
    assert.equal((storedJob.inputPayload as Record<string, unknown>).attemptNo, 3);
    assert.equal(storedJob.state, 'queued');

    await services.mediaJobs.cancelJob(mediaAuth, jobId);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    const genEvents = capture.events.filter((e) => e.event === 'generation_finished');
    assert.equal(genEvents.length, 3);
    assert.deepEqual(
      genEvents.map((e) => [e.properties.attempt_no, e.properties.outcome]),
      [
        [1, 'failure'],
        [2, 'success'],
        [3, 'cancelled'],
      ],
    );
  });

  it('Fix 8: cross-repo prod hosts, credential/Luhn/URL sanitization, template clone/duplicate work_created, and queued export cancel', async () => {
    // 8a. Cross-repo prod host allowlist accepts all 5 newly aligned AMR hosts.
    const prodCapture = createPosthogCapture();
    const prodTracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'production',
        APP_POSTHOG_TOKEN: ['phc', 'prodhosttest123'].join('_'),
      },
      { posthogFetch: prodCapture.fetchFn },
    );
    for (const host of [
      'cloud.open-design.ai',
      'console.open-design.ai',
      'api.open-design.ai',
      'amr-api.open-design.ai',
      'go.open-design.ai',
    ]) {
      const accepted = prodTracking.acceptBrowserBatch(
        {
          events: [
            {
              event_id: randomUUID(),
              event_name: 'page_viewed',
              schema_version: 2,
              occurred_at: new Date().toISOString(),
              emitter: 'client',
              product: 'opendesign',
              surface: 'cloud_web',
              device_id: randomUUID(),
              visit_id: randomUUID(),
              properties: { page: 'explore' },
            },
          ],
        },
        { origin: `https://${host}` },
      );
      assert.equal(accepted, 1, `production allowlist must accept ${host}`);
    }
    await prodTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(prodCapture.events.length, 5);

    // 8b. Sanitization rejects credentials, Luhn credit cards, and URLs while preserving valid UUIDs and turn IDs.
    const synthSk = ['sk', 'live', 'abcdef123456'].join('_');
    const synthPk = ['pk', 'live', 'abcdef123456'].join('_');
    const synthGhp = ['ghp', '1234567890abcd'].join('_');
    const synthBearer = ['Bearer', 'secretToken99'].join(' ');
    const synthJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0In0'].join('.');
    const synthCard = ['4111', '1111', '1111', '1111'].join('-');
    const synthCardCompact = ['4111', '1111', '1111', '1111'].join('');

    for (const bad of [synthSk, synthPk, synthGhp, synthJwt, synthCard, synthCardCompact, 'https://evil.example/id']) {
      assert.equal(sanitizeV2EntityId(bad), undefined, `sanitizeV2EntityId must reject ${bad.slice(0, 6)}...`);
    }
    for (const bad of [synthSk, synthPk, synthGhp, synthBearer, synthJwt, synthCard, 'visit https://evil.example now']) {
      assert.equal(sanitizeV2ShortText(bad), undefined, `sanitizeV2ShortText must reject ${bad.slice(0, 6)}...`);
    }
    assert.equal(sanitizeV2EntityId('55555555-5555-4555-8555-555555555555'), '55555555-5555-4555-8555-555555555555');
    assert.equal(sanitizeV2EntityId('og-turn:chat-1:req-1'), 'og-turn:chat-1:req-1');
    const badEventCheck = validateV2Event({
      event_id: randomUUID(),
      event_name: 'page_viewed',
      schema_version: 2,
      occurred_at: new Date().toISOString(),
      received_at: new Date().toISOString(),
      emitter: 'client',
      product: 'opendesign',
      surface: 'cloud_web',
      app_version: '2.2.0',
      app_commit: '1234567',
      env: 'test',
      account_id: null,
      workspace_id: null,
      workspace_type: 'none',
      distinct_id: randomUUID(),
      is_internal: false,
      is_bot: false,
      studio: 'none',
      work_type: 'none',
      device_id: randomUUID(),
      visit_id: randomUUID(),
      locale: null,
      timezone: null,
      utc_offset_minutes: null,
      country: null,
      region: null,
      device_type: null,
      os: null,
      browser: null,
      page: 'explore',
      utm_campaign: synthCard,
    });
    assert.equal(badEventCheck.ok, false);

    // 8f. Template clone/open, project duplicate, and queued export cancel emit v2 events.
    const covCapture = createPosthogCapture();
    const covTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: covCapture.fetchFn });
    const actorAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_cov_1',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws_ext_cov_1',
      workspaceType: 'personal',
      role: 'owner',
      authMode: 'oidc',
      authMethod: 'session_cookie',
      scopes: ['projects:read', 'projects:write', 'exports:write'],
    };

    let cloneCall = 0;
    const catalogApp = new Hono();
    catalogApp.use('*', async (c, next) => {
      c.set('auth' as never, actorAuth as never);
      await next();
    });
    catalogApp.route(
      '/motion-api',
      createCatalogRoutes({
        basePath: '',
        cloudTracking: covTracking,
        catalog: {
          async cloneTemplateToProject() {
            cloneCall += 1;
            return {
              projectId: cloneCall === 1 ? 'proj_tpl_1' : 'proj_tpl_1',
              sessionId: 'sess_tpl_1',
              artifactId: 'art_tpl_1',
              title: 'Cloned',
              revision: 'rev_1',
              versionId: 'ver_1',
              versionNumber: 1,
              historySeq: 1,
              activeProjectId: 'proj_tpl_1',
              templateId: 'hero-launch',
              replayed: cloneCall > 1,
              files: [],
            };
          },
        } as never,
      }),
    );

    const cloneRes1 = await catalogApp.request('/motion-api/templates/hero-launch/clone', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-clone-1' }),
    });
    assert.equal(cloneRes1.status, 201);
    const cloneRes2 = await catalogApp.request('/motion-api/templates/hero-launch/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-clone-1' }),
    });
    assert.equal(cloneRes2.status, 200);

    const projectsApp = createProjectsRouter({
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      assetNames: {} as never,
      workRounds: {} as never,
      cloudTracking: covTracking,
      resolveAuth: () => actorAuth,
      archives: {
        async duplicateProject() {
          return {
            projectId: 'proj_dup_1',
            sessionId: 'sess_dup_1',
            artifactId: 'art_dup_1',
            title: 'Copy',
            revision: 'rev_2',
            versionId: 'ver_2',
            versionNumber: 1,
            historySeq: 1,
            activeProjectId: 'proj_dup_1',
            replayed: false,
          };
        },
      } as never,
    });

    const dupRes = await projectsApp.request('/motion-api/projects/proj_src_1/duplicate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-dup-1' }),
    });
    assert.equal(dupRes.status, 201);

    const queuedExportId = randomUUID();
    const queuedExportProjectId = randomUUID();
    const exportRow = {
      id: queuedExportId,
      workspaceId: actorAuth.workspaceId,
      projectId: queuedExportProjectId,
      kind: 'export_render',
      state: 'queued',
      stage: 'queued',
      progress: 0,
      versionId: randomUUID(),
      revision: 'a'.repeat(64),
      requestId: 'req-exp-cancel-1',
      idempotencyKey: 'req-exp-cancel-1',
      inputPayload: {
        format: 'mp4',
        outputName: 'video.mp4',
        compositionPath: 'index.html',
        attemptNo: 1,
        hasManualEdit: true,
        caller: 'user',
        accountId: 'acct_cov_1',
        externalWorkspaceId: 'ws_ext_cov_1',
        workspaceType: 'personal',
        traceId: 'req-exp-cancel-1',
      },
      resultJson: null,
      errorCode: null,
      errorMessage: null,
      createdAt: new Date(Date.now() - 2500),
      startedAt: null,
      terminalAt: null,
      updatedAt: new Date(),
    };
    const fakeExportDb = {
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        const tx = {
          select() {
            return {
              from() {
                return {
                  where() {
                    return {
                      for() {
                        return {
                          limit: async () => [exportRow],
                        };
                      },
                    };
                  },
                };
              },
            };
          },
          update() {
            return {
              set(patch: Record<string, unknown>) {
                return {
                  where() {
                    return {
                      returning: async () => [{ ...exportRow, ...patch }],
                    };
                  },
                };
              },
            };
          },
        };
        return fn(tx);
      },
    } as unknown as Database;

    const exportSvc = new ExportService({
      db: fakeExportDb,
      storage: {} as StoragePort,
      queues: {
        enqueueRenderExport: async () => ({ id: queuedExportId }),
        renderExport: { getJob: async () => null },
      } as never,
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
      cloudTracking: covTracking,
    });
    const cancelledExport = await exportSvc.cancelExport(actorAuth, queuedExportId);
    assert.equal(cancelledExport.state, 'cancelled');

    await covTracking.shutdown({ timeoutMs: 2000 });
    const createdEvents = covCapture.events.filter((e) => e.event === 'work_created');
    const cancelledExports = covCapture.events.filter((e) => e.event === 'export_finished');
    assert.equal(createdEvents.length, 2);
    assert.equal(createdEvents[0]!.properties.work_id, 'proj_tpl_1');
    assert.equal(createdEvents[0]!.properties.create_mode, 'template');
    assert.equal(createdEvents[0]!.properties.template_id, 'hero-launch');
    assert.equal(createdEvents[1]!.properties.work_id, 'proj_dup_1');
    assert.equal(createdEvents[1]!.properties.create_mode, 'remix');
    assert.equal(createdEvents[1]!.properties.source_work_id, 'proj_src_1');
    assert.equal(cancelledExports.length, 1);
    assert.equal(cancelledExports[0]!.properties.export_id, queuedExportId);
    assert.equal(cancelledExports[0]!.properties.outcome, 'cancelled');
    assert.equal(cancelledExports[0]!.properties.has_manual_edit, true);
  });

  it('Round 2 Fix 2: public share page bounds hanging getShareTrackingMeta to 150ms and returns 200 OK raw HTML', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const slug = randomUUID();
    const rawHtml = Buffer.from('<!doctype html><html><body><h1>Hanging Meta Resilience</h1></body></html>');

    const routes = publicPreviewRoutes(
      'game',
      {
        origin: 'https://share.open-design.ai',
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta() {
          return new Promise(() => {
            // Intentionally never resolves to simulate a hung DB query.
          });
        },
      },
      'https://app.open-design.ai',
      { cloudTracking },
    );

    const app = new Hono();
    app.route('/share/game', routes);
    const t0 = Date.now();
    const res = await app.request(`/share/game/${slug}/index.html`);
    const elapsedMs = Date.now() - t0;

    assert.equal(res.status, 200);
    assert.equal(await res.text(), rawHtml.toString('utf8'));
    assert.ok(elapsedMs < 600, `Public share page must return promptly on hung metadata lookup (took ${elapsedMs}ms)`);
    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('Round 2 Fix 3: POST /motion-api/feedback enforces object-level authorization for workId, exportId, and turnId', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const userA = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_obj_a',
      appUserId: 'acct_obj_a',
      email: 'obja@example.test',
      displayName: 'Obj A',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_obj_a',
      workspaceName: 'Obj A WS',
      role: 'owner',
    });
    const userB = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_obj_b',
      appUserId: 'acct_obj_b',
      email: 'objb@example.test',
      displayName: 'Obj B',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_obj_b',
      workspaceName: 'Obj B WS',
      role: 'owner',
    });
    const sessionA = await createBrowserSession(store, {
      userId: userA.user.id,
      workspaceId: userA.workspace.id,
    });
    const sessionB = await createBrowserSession(store, {
      userId: userB.user.id,
      workspaceId: userB.workspace.id,
    });

    const workInTrackingWorks = 'work_owned_by_a';
    const projectUuidOwnedByA = randomUUID();
    const exportUuidOwnedByA = randomUUID();
    const mediaJobUuidOwnedByA = randomUUID();
    const turnOwnedByA = 'turn_owned_by_a';
    const turnSameAccountOtherWorkspace = 'turn_same_acct_other_ws';
    const turnMissingWorkspace = 'turn_missing_ws';
    const turnMissingAccount = 'turn_missing_acct';
    const feedbackIdOtherWorkspace = 'fb_same_acct_other_ws';
    const feedbackIdOtherTarget = 'fb_same_ws_other_work';
    const chatOwnedByA = 'chat_owned_by_a';

    const pgDialect = new PgDialect();
    const insertedRows: Array<Record<string, unknown>> = [];
    const upsertSetWhereSqls: string[] = [];
    const fakeDb = {
      select() {
        return {
          from(table: unknown) {
            return {
              where(whereSql: SQL) {
                const { params } = pgDialect.sqlToQuery(whereSql);
                const lookupKey = String(params[0] ?? '');
                return {
                  async limit() {
                    if (table === trackingWorks) {
                      if (lookupKey === workInTrackingWorks) {
                        return [{ workspaceId: 'ws_ext_obj_a', authorAccountId: 'acct_obj_a' }];
                      }
                      return [];
                    }
                    if (table === projects) {
                      if (lookupKey === projectUuidOwnedByA) {
                        return [{ workspaceId: userA.workspace.id }];
                      }
                      return [];
                    }
                    if (table === jobs) {
                      if (lookupKey === exportUuidOwnedByA) {
                        return [{ workspaceId: userA.workspace.id, kind: 'export_render' }];
                      }
                      if (lookupKey === mediaJobUuidOwnedByA) {
                        return [{ workspaceId: userA.workspace.id, kind: 'media_generate' }];
                      }
                      return [];
                    }
                    if (table === trackingTurnRuns) {
                      if (lookupKey === turnOwnedByA) {
                        return [{ chatId: chatOwnedByA, accountId: 'acct_obj_a', workspaceId: 'ws_ext_obj_a' }];
                      }
                      if (lookupKey === turnSameAccountOtherWorkspace) {
                        return [{ chatId: chatOwnedByA, accountId: 'acct_obj_a', workspaceId: 'ws_ext_other_team' }];
                      }
                      if (lookupKey === turnMissingWorkspace) {
                        return [{ chatId: chatOwnedByA, accountId: 'acct_obj_a', workspaceId: null }];
                      }
                      if (lookupKey === turnMissingAccount) {
                        return [{ chatId: chatOwnedByA, accountId: null, workspaceId: 'ws_ext_obj_a' }];
                      }
                      return [];
                    }
                    if (table === workFeedback) {
                      if (lookupKey === feedbackIdOtherWorkspace) {
                        return [
                          {
                            accountId: 'acct_obj_a',
                            workspaceId: 'ws_ext_other_team',
                            feedbackScene: 'work',
                            workId: workInTrackingWorks,
                            turnId: null,
                            exportId: null,
                          },
                        ];
                      }
                      if (lookupKey === feedbackIdOtherTarget) {
                        return [
                          {
                            accountId: 'acct_obj_a',
                            workspaceId: 'ws_ext_obj_a',
                            feedbackScene: 'work',
                            workId: 'work_different_target',
                            turnId: null,
                            exportId: null,
                          },
                        ];
                      }
                      return [];
                    }
                    return [];
                  },
                };
              },
            };
          },
        };
      },
      insert() {
        return {
          values(row: Record<string, unknown>) {
            return {
              onConflictDoUpdate(opts: { setWhere?: SQL }) {
                if (opts.setWhere) {
                  upsertSetWhereSqls.push(pgDialect.sqlToQuery(opts.setWhere).sql);
                }
                return {
                  async returning() {
                    insertedRows.push(row);
                    return [{ feedbackId: String(row.feedbackId ?? '') }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const { app, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const postFeedback = (token: string, body: Record<string, unknown>) =>
      app.request('/motion-api/feedback', {
        method: 'POST',
        headers: {
          Origin: PUBLIC_ORIGIN,
          'content-type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify(body),
      });

    // 1. User B submitting feedback for User A's work in tracking_works -> 403.
    const r1 = await postFeedback(sessionB.token, {
      feedbackScene: 'work',
      action: 'rate',
      rating: 'negative',
      workId: workInTrackingWorks,
    });
    assert.equal(r1.status, 403);

    // 2. User B submitting feedback for User A's UUID project (not yet in tracking_works) -> 403.
    const r2 = await postFeedback(sessionB.token, {
      feedbackScene: 'work',
      action: 'rate',
      rating: 'negative',
      workId: projectUuidOwnedByA,
    });
    assert.equal(r2.status, 403);

    // 3. User B submitting feedback for User A's export job -> 403.
    const r3 = await postFeedback(sessionB.token, {
      feedbackScene: 'export',
      action: 'rate',
      score: 2,
      exportId: exportUuidOwnedByA,
    });
    assert.equal(r3.status, 403);

    // 4. User B submitting feedback for User A's turn -> 403.
    const r4 = await postFeedback(sessionB.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: turnOwnedByA,
    });
    assert.equal(r4.status, 403);

    // 5. User A submitting turn feedback with mismatched chatId/turnId -> 400.
    const r5 = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: 'chat_wrong_id',
      turnId: turnOwnedByA,
    });
    assert.equal(r5.status, 400);

    // 6. Round 3 Fix 2: fail closed on missing workId, missing/non-UUID/wrong-kind exportId, missing turnId, and same-account different-workspace turnId.
    const rMissingWorkSlug = await postFeedback(sessionA.token, {
      feedbackScene: 'work',
      action: 'rate',
      rating: 'negative',
      workId: 'work_does_not_exist',
    });
    assert.equal(rMissingWorkSlug.status, 404);

    const rMissingWorkUuid = await postFeedback(sessionA.token, {
      feedbackScene: 'work',
      action: 'rate',
      rating: 'negative',
      workId: randomUUID(),
    });
    assert.equal(rMissingWorkUuid.status, 404);

    const rMissingExportNonUuid = await postFeedback(sessionA.token, {
      feedbackScene: 'export',
      action: 'rate',
      score: 5,
      exportId: 'not-a-uuid-export',
    });
    assert.equal(rMissingExportNonUuid.status, 404);

    const rMissingExportUuid = await postFeedback(sessionA.token, {
      feedbackScene: 'export',
      action: 'rate',
      score: 5,
      exportId: randomUUID(),
    });
    assert.equal(rMissingExportUuid.status, 404);

    const rWrongKindExport = await postFeedback(sessionA.token, {
      feedbackScene: 'export',
      action: 'rate',
      score: 5,
      exportId: mediaJobUuidOwnedByA,
    });
    assert.equal(rWrongKindExport.status, 403);

    const rMissingTurn = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: 'turn_does_not_exist',
    });
    assert.equal(rMissingTurn.status, 404);

    const rSameAccountOtherWsTurn = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: turnSameAccountOtherWorkspace,
    });
    assert.equal(rSameAccountOtherWsTurn.status, 403);

    // 6b. Round 4 Fix 2: turnId missing stored workspaceId or accountId -> 403; explicit feedbackId cross-workspace or cross-target overwrite -> 403.
    const rMissingTurnWs = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: turnMissingWorkspace,
    });
    assert.equal(rMissingTurnWs.status, 403);

    const rMissingTurnAcct = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: turnMissingAccount,
    });
    assert.equal(rMissingTurnAcct.status, 403);

    const rFeedbackIdOtherWs = await postFeedback(sessionA.token, {
      feedbackId: feedbackIdOtherWorkspace,
      feedbackScene: 'work',
      action: 'update',
      rating: 'positive',
      workId: workInTrackingWorks,
    });
    assert.equal(rFeedbackIdOtherWs.status, 403);

    const rFeedbackIdOtherTarget = await postFeedback(sessionA.token, {
      feedbackId: feedbackIdOtherTarget,
      feedbackScene: 'work',
      action: 'update',
      rating: 'positive',
      workId: workInTrackingWorks,
    });
    assert.equal(rFeedbackIdOtherTarget.status, 403);

    // 7. User A submitting valid feedback for own turn + work and own export_render job -> 201.
    const r6 = await postFeedback(sessionA.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId: chatOwnedByA,
      turnId: turnOwnedByA,
      workId: workInTrackingWorks,
    });
    assert.equal(r6.status, 201);

    const r7 = await postFeedback(sessionA.token, {
      feedbackScene: 'export',
      action: 'rate',
      score: 9,
      exportId: exportUuidOwnedByA,
    });
    assert.equal(r7.status, 201);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(insertedRows.length, 2);
    assert.equal(capture.events.length, 2);
    assert.equal(capture.events[0]!.properties.account_id, 'acct_obj_a');
    assert.equal(capture.events[1]!.properties.export_id, exportUuidOwnedByA);
    assert.ok(
      upsertSetWhereSqls.every(
        (sqlText) =>
          sqlText.includes('"account_id"') &&
          sqlText.includes('"workspace_id"') &&
          sqlText.includes('"feedback_scene"') &&
          sqlText.includes('"work_id"') &&
          sqlText.includes('"turn_id"') &&
          sqlText.includes('"export_id"'),
      ),
      'work_feedback upsert setWhere must guard account_id, workspace_id, feedback_scene, work_id, turn_id, and export_id',
    );
  });

  it('Round 2 Fix 5a: Pilot turn negative feedback resolves user message UUID to canonical Pilot turn_id for feedback_forced labeling', async () => {
    const chatId = 'chat_pilot_fb_1';
    const userMessageId = randomUUID();
    const pilotReqId = `og-turn:${chatId}:req-pilot-fb-1`;
    const canonicalPilotTurnId = canonicalV2TurnId(pilotReqId)!;
    assert.equal(canonicalPilotTurnId, pilotReqId);

    // 1. Completed Pilot turn stored trackingTurnId on user message -> UI passes userMessageId.
    const resolvedFromMessage = resolveCanonicalFeedbackTurnId({
      rawTurnId: userMessageId,
      messages: [
        { id: userMessageId, role: 'user', trackingTurnId: canonicalPilotTurnId },
        { id: randomUUID(), role: 'assistant' },
      ],
    });
    assert.equal(resolvedFromMessage, canonicalPilotTurnId);

    // 2. Legacy in-flight Pilot turn without trackingTurnId falls back to activePilotRequestId.
    const longPilotReqId = `og-turn:${chatId}:${'x'.repeat(140)}`;
    const expectedHashedPilotTurnId = canonicalV2TurnId(longPilotReqId)!;
    const resolvedFromActivePilot = resolveCanonicalFeedbackTurnId({
      rawTurnId: userMessageId,
      messages: [{ id: userMessageId, role: 'user' }],
      activePilotRequestId: longPilotReqId,
    });
    assert.equal(resolvedFromActivePilot, expectedHashedPilotTurnId);

    // 3. End-to-end join: work_feedback.turn_id matches TurnColdArchiveRecord.turn_id -> feedback_forced!
    const archiveRecord: TurnColdArchiveRecord = {
      turn_id: canonicalPilotTurnId,
      chat_id: chatId,
      anon_session_key: 'anon_pilot_session_1',
      work_id: 'game_pilot_fb_1',
      work_type: 'game',
      studio: 'game',
      turn_index: 2,
      occurred_at: '2026-12-08T10:00:00.000Z',
      expires_at: '2027-01-07T10:00:00.000Z',
      workspace_type: 'personal',
      outcome: 'success',
      is_work_modified: true,
      is_usable_after_turn: true,
      is_work_usable_before_turn: true,
      tool_sequence: ['file_write', 'opendesign_verify'],
      attachment_kinds: [],
      redacted_user_intent: 'Fix collision bug in level 2',
      redacted_assistant_summary: 'Updated collision boxes.',
    };
    const fakeFeedbackDb = {
      select() {
        return {
          from(table: unknown) {
            return {
              where() {
                if (table === workFeedback) {
                  return {
                    orderBy: async () => [
                      {
                        turnId: resolvedFromMessage,
                        feedbackScene: 'turn',
                        action: 'rate',
                        rating: 'negative',
                        updatedAt: new Date('2026-12-08T10:05:00.000Z'),
                        createdAt: new Date('2026-12-08T10:05:00.000Z'),
                      },
                    ],
                  };
                }
                return Object.assign(Promise.resolve([]), {
                  orderBy: async () => [],
                });
              },
            };
          },
        };
      },
    } as unknown as Database;

    const enriched = await enrichTurnArchiveRecordsForLabeling({
      db: fakeFeedbackDb,
      records: [archiveRecord],
    });
    assert.equal(enriched.length, 1);
    assert.equal(enriched[0]!.has_negative_feedback, true);
    const sampling = selectTurnForLabeling(enriched[0]!, { successSampleRate: 0.01 });
    assert.equal(sampling.selected, true);
    assert.equal(sampling.sampleReason, 'feedback_forced');
  });

  it('Round 2 Fix 5b: MCP manageProject duplicate emits work_created for own_agent and external_client and suppresses replays', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const recordedMilestones: Array<Record<string, unknown>> = [];
    let dupCounter = 0;
    const ports = createMcpDomainPorts({
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as never,
      config,
      runtimeRoot: process.cwd(),
      authStore: new InMemoryAuthStore(),
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      catalog: {} as never,
      assets: {} as never,
      exports: {} as never,
      workRounds: {} as never,
      assetNames: {} as never,
      archives: {
        async duplicateProject(_auth: AuthContext, _projectId: string, input: { requestId?: string }) {
          dupCounter += 1;
          return {
            projectId: `proj_mcp_dup_${dupCounter}`,
            sessionId: 'sess_1',
            artifactId: 'art_1',
            title: 'Duplicated',
            revision: 'rev_1',
            versionId: 'ver_1',
            versionNumber: 1,
            historySeq: 1,
            activeProjectId: `proj_mcp_dup_${dupCounter}`,
            replayed: input.requestId === 'req-replay',
          };
        },
      } as never,
      importAssets: {} as never,
      gateway: new MockModelGateway(),
      cloudTracking: tracking,
      workUsableMilestones: {
        async recordWorkCreated(input: Record<string, unknown>) {
          recordedMilestones.push(input);
        },
      } as never,
      mediaJobs: {} as never,
    });

    const pilotAuth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_mcp_dup_1',
      email: 'pilot@example.test',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws_ext_mcp_dup_1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pilot_turn',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
    };
    const extAuth: AuthContext = {
      ...pilotAuth,
      authMethod: 'oauth_bearer',
      clientId: 'claude-code',
    };

    await ports.projects!.manageProject(pilotAuth, {
      action: 'duplicate',
      projectId: 'proj_src_pilot',
      requestId: 'req-dup-pilot',
    });
    await ports.projects!.manageProject(extAuth, {
      action: 'duplicate',
      projectId: 'proj_src_ext',
      requestId: 'req-dup-ext',
    });
    await ports.projects!.manageProject(extAuth, {
      action: 'duplicate',
      projectId: 'proj_src_ext',
      requestId: 'req-replay',
    });

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(recordedMilestones.length, 2);
    assert.equal(capture.events.length, 2);

    const [pilotEvt, extEvt] = capture.events;
    assert.equal(pilotEvt!.event, 'work_created');
    assert.equal(pilotEvt!.properties.work_id, 'proj_mcp_dup_1');
    assert.equal(pilotEvt!.properties.create_mode, 'remix');
    assert.equal(pilotEvt!.properties.source_work_id, 'proj_src_pilot');
    assert.equal(pilotEvt!.properties.caller, 'own_agent');
    assert.equal(pilotEvt!.properties.surface, 'cloud_web');

    assert.equal(extEvt!.event, 'work_created');
    assert.equal(extEvt!.properties.work_id, 'proj_mcp_dup_2');
    assert.equal(extEvt!.properties.create_mode, 'remix');
    assert.equal(extEvt!.properties.source_work_id, 'proj_src_ext');
    assert.equal(extEvt!.properties.caller, 'external_client');
    assert.equal(extEvt!.properties.client_app, 'claude');
    assert.equal(extEvt!.properties.surface, 'external_mcp');
  });

  it('Round 2 Fix 5c: One Tap preserves odDeviceIdConsent=false, DNT suppresses touch cookies/UTMs, and login/One Tap sanitize credentials/URLs/cards', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const AMR_ONE_TAP_URL = 'http://amr-api.internal:18080';
    const ONE_TAP_TOKEN = 'onetap-secret-r2-token';
    const deviceUuid = '66666666-6666-4666-8666-666666666666';
    const syntheticKey = ['sk', 'live', 'abc1234567890xyz'].join('_');
    const syntheticCard = ['4111', '1111', '1111', '1111'].join('-');

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/oauth',
      OIDC_CLIENT_ID: 'openmotion-web',
      OIDC_CLIENT_SECRET: 'test-oidc-secret',
      OIDC_CALLBACK_URL: `${PUBLIC_ORIGIN}/auth/callback`,
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
      AMR_INTERNAL_ONE_TAP_URL: AMR_ONE_TAP_URL,
      AMR_INTERNAL_ONE_TAP_TOKEN: ONE_TAP_TOKEN,
    });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const oidc = new OidcService(
      {
        issuer: 'https://amr-api.open-design.ai/oauth',
        clientId: 'openmotion-web',
        clientSecret: 'test-oidc-secret',
        callbackUrl: `${PUBLIC_ORIGIN}/auth/callback`,
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: 'https://amr-api.open-design.ai/oauth',
          authorization_endpoint: 'https://amr-api.open-design.ai/oauth/authorize',
          token_endpoint: 'https://amr-api.open-design.ai/oauth/token',
          id_token_signing_alg_values_supported: ['HS256'],
        },
      },
      cache,
    );

    const exchangeRequests: Array<{ body: Record<string, unknown>; headers: Record<string, string> }> = [];
    let challengeSeq = 0;
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://amr-api.open-design.ai',
      internalToken: 'amr-internal-r2-token',
      oneTapApiUrl: AMR_ONE_TAP_URL,
      oneTapInternalToken: ONE_TAP_TOKEN,
      cache,
      fetcher: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith('/one-tap/challenge')) {
          challengeSeq += 1;
          return Response.json({
            challengeId: `otc_r2_5c_${challengeSeq}`,
            nonce: `nonce_r2_5c_${challengeSeq}`,
            clientId: 'gid-r2-5c',
            expiresAt: new Date(Date.now() + 900_000).toISOString(),
          });
        }
        if (url.endsWith('/one-tap/exchange')) {
          const hdrs: Record<string, string> = {};
          new Headers(init?.headers).forEach((v, k) => {
            hdrs[k.toLowerCase()] = v;
          });
          exchangeRequests.push({
            body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
            headers: hdrs,
          });
          return Response.json({
            ok: true,
            authUserId: 'auth_r2_5c',
            appUserId: 'acct_r2_5c',
            email: 'r25c@example.test',
            name: 'R2 5C',
            image: null,
            isNewUser: false,
            planTier: 'free',
          });
        }
        if (url.includes('/api/internal/identity/auth_r2_5c')) {
          return Response.json({
            active: true,
            status: 'active',
            authUserId: 'auth_r2_5c',
            appUserId: 'acct_r2_5c',
            email: 'r25c@example.test',
            name: 'R2 5C',
            workspace: {
              workspaceId: 'ws_amr_r2_5c',
              workspaceName: 'R2 5C Personal',
              workspaceType: 'personal',
              workspaceMemberId: 'wm_r2_5c',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          });
        }
        throw new Error(`Unexpected AMR URL: ${url}`);
      },
    });

    const app = new Hono();
    app.route('/', createAuthRoutes({ config, store, cache, oidc, amrIdentity }));

    // 1. /auth/login blocks credentials, URLs, and Luhn cards in utm_* and od_ref_* while keeping clean params.
    const loginSanitizeRes = await app.request(
      `/auth/login?utm_source=${encodeURIComponent(syntheticKey)}&utm_medium=https%3A%2F%2Fevil.example%2Fp&utm_campaign=${encodeURIComponent(syntheticCard)}&utm_content=clean_banner&od_ref_share=${encodeURIComponent(syntheticKey)}&od_ref_work=work_clean_1`,
    );
    assert.equal(loginSanitizeRes.status, 302);
    const loginCleanLoc = new URL(loginSanitizeRes.headers.get('location')!);
    assert.equal(loginCleanLoc.searchParams.get('utm_source'), null);
    assert.equal(loginCleanLoc.searchParams.get('utm_medium'), null);
    assert.equal(loginCleanLoc.searchParams.get('utm_campaign'), null);
    assert.equal(loginCleanLoc.searchParams.get('od_ref_share'), null);
    assert.equal(loginCleanLoc.searchParams.get('utm_content'), 'clean_banner');
    assert.equal(loginCleanLoc.searchParams.get('od_ref_work'), 'work_clean_1');

    // 2. /auth/login with DNT=1 suppresses utm_* and od_ref_* completely.
    const loginDntRes = await app.request(
      '/auth/login?utm_source=twitter&od_ref_share=share_1&od_ref_work=work_1&ref=REF1',
      { headers: { dnt: '1', Cookie: `od_device_id=${deviceUuid}` } },
    );
    assert.equal(loginDntRes.status, 302);
    const loginDntLoc = new URL(loginDntRes.headers.get('location')!);
    assert.equal(loginDntLoc.searchParams.get('device_id'), null);
    assert.equal(loginDntLoc.searchParams.get('utm_source'), null);
    assert.equal(loginDntLoc.searchParams.get('od_ref_share'), null);
    assert.equal(loginDntLoc.searchParams.get('od_ref_work'), null);
    assert.equal(loginDntLoc.searchParams.get('ref'), null);

    // 3. One Tap with explicit odDeviceIdConsent=false preserves false and suppresses deviceId even with cookie.
    const ch1 = await requestOneTapChallenge(app, PUBLIC_ORIGIN);
    const ex1 = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${ch1.challengeCookie}; od_device_id=${deviceUuid}`,
      },
      body: JSON.stringify({
        challengeId: ch1.challengeId,
        idToken: 'id_tok_consent_false',
        attribution: {
          odDeviceIdConsent: false,
          deviceId: deviceUuid,
          utmSource: syntheticKey,
          utmCampaign: 'launch_clean',
        },
      }),
    });
    assert.equal(ex1.status, 200);
    const ex1Req = exchangeRequests[0]!;
    const ex1Attr = ex1Req.body.attribution as Record<string, unknown>;
    assert.equal(ex1Attr.odDeviceIdConsent, false, 'Explicit odDeviceIdConsent=false must be preserved');
    assert.equal(ex1Attr.deviceId, undefined, 'odDeviceIdConsent=false must suppress deviceId');
    assert.equal(ex1Req.headers['x-od-device-id'], undefined);
    assert.equal(ex1Attr.utmSource, undefined, 'Credential-like utmSource must be blocked');
    assert.equal(ex1Attr.utmCampaign, 'launch_clean');

    // 4. One Tap with Sec-GPC: 1 suppresses historical od_first_touch, od_last_touch cookies, UTMs, and referralCode.
    const ch2 = await requestOneTapChallenge(app, PUBLIC_ORIGIN);
    const touchJson = encodeURIComponent(JSON.stringify({ utm_source: 'ads', capturedAt: '2026-12-01T00:00:00Z' }));
    const ex2 = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        'sec-gpc': '1',
        Cookie: `${ch2.challengeCookie}; od_device_id=${deviceUuid}; od_first_touch=${touchJson}; od_last_touch=${touchJson}`,
      },
      body: JSON.stringify({
        challengeId: ch2.challengeId,
        idToken: 'id_tok_gpc',
        referralCode: 'REF99',
        attribution: {
          utmSource: 'twitter',
          utmCampaign: 'spring',
          refShareId: 'share_abc',
          firstTouch: { utm_source: 'body_ads' },
          lastTouch: { utm_source: 'body_ads_2' },
        },
      }),
    });
    assert.equal(ex2.status, 200);
    const ex2Req = exchangeRequests[1]!;
    const ex2Attr = (ex2Req.body.attribution ?? {}) as Record<string, unknown>;
    assert.equal(ex2Attr.deviceId, undefined);
    assert.equal(ex2Attr.firstTouch, undefined, 'Sec-GPC must suppress od_first_touch');
    assert.equal(ex2Attr.lastTouch, undefined, 'Sec-GPC must suppress od_last_touch');
    assert.equal(ex2Attr.utmSource, undefined, 'Sec-GPC must suppress utmSource');
    assert.equal(ex2Attr.utmCampaign, undefined, 'Sec-GPC must suppress utmCampaign');
    assert.equal(ex2Attr.refShareId, undefined, 'Sec-GPC must suppress refShareId');
    assert.equal(ex2Req.body.referralCode, undefined, 'Sec-GPC must suppress referralCode');

    // 5. Round 3 Fix 4: legacy odEntry.odDeviceIdConsent=false is lifted to top-level denial while stripped from odEntry.
    const ch3 = await requestOneTapChallenge(app, PUBLIC_ORIGIN);
    const ex3 = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${ch3.challengeCookie}; od_device_id=${deviceUuid}`,
      },
      body: JSON.stringify({
        challengeId: ch3.challengeId,
        idToken: 'id_tok_legacy_consent_false',
        attribution: {
          deviceId: deviceUuid,
          odEntry: {
            sourceProduct: 'open_design',
            odDeviceId: 'dev_legacy_claimed',
            odDeviceIdConsent: false,
          },
        },
      }),
    });
    assert.equal(ex3.status, 200);
    const ex3Req = exchangeRequests[2]!;
    const ex3Attr = ex3Req.body.attribution as Record<string, unknown>;
    const ex3OdEntry = ex3Attr.odEntry as Record<string, unknown>;
    assert.equal(ex3Attr.odDeviceIdConsent, false, 'Legacy odEntry.odDeviceIdConsent=false must lift to top-level denial');
    assert.equal(ex3Attr.deviceId, undefined, 'Legacy odEntry.odDeviceIdConsent=false must suppress deviceId');
    assert.equal(ex3Req.headers['x-od-device-id'], undefined);
    assert.equal(ex3OdEntry.odDeviceId, undefined);
    assert.equal(ex3OdEntry.odDeviceIdConsent, undefined);

    // 6. Round 4 Fix 3: strict deny-wins when top-level odDeviceIdConsent=true conflicts with odEntry.odDeviceIdConsent=false.
    const ch4 = await requestOneTapChallenge(app, PUBLIC_ORIGIN);
    const ex4 = await app.request('/auth/one-tap', {
      method: 'POST',
      headers: {
        Origin: PUBLIC_ORIGIN,
        'content-type': 'application/json',
        Cookie: `${ch4.challengeCookie}; od_device_id=${deviceUuid}`,
      },
      body: JSON.stringify({
        challengeId: ch4.challengeId,
        idToken: 'id_tok_deny_wins',
        odDeviceIdConsent: true,
        attribution: {
          odDeviceIdConsent: true,
          deviceId: deviceUuid,
          odEntry: {
            sourceProduct: 'open_design',
            odDeviceIdConsent: false,
          },
        },
      }),
    });
    assert.equal(ex4.status, 200);
    const ex4Req = exchangeRequests[3]!;
    const ex4Attr = ex4Req.body.attribution as Record<string, unknown>;
    assert.equal(ex4Attr.odDeviceIdConsent, false, 'Deny-wins: odEntry.odDeviceIdConsent=false must override top-level true');
    assert.equal(ex4Attr.deviceId, undefined, 'Deny-wins must suppress deviceId');
    assert.equal(ex4Req.headers['x-od-device-id'], undefined);
  });

  it('Round 2 Fix 5d: concurrent resumeJob calls guard on state=failed so only one succeeds and attemptNo never collides', async () => {
    const workspaceId = randomUUID();
    const jobId = randomUUID();
    const pgDialect = new PgDialect();

    let jobRow = {
      id: jobId,
      workspaceId,
      projectId: null,
      kind: 'media_generate',
      state: 'failed',
      stage: 'failed',
      progress: 0,
      versionId: null,
      revision: null,
      workId: null,
      requestId: 'req-orig',
      idempotencyKey: 'req-orig',
      requestHash: null,
      inputPayload: { attemptNo: 1, model: 'test/model' },
      resultJson: null,
      remoteId: 'remote-upstream-1',
      remoteTerminal: false,
      savePending: false,
      failureStage: 'polling',
      errorCode: 'UPSTREAM_TIMEOUT',
      errorMessage: 'Upstream timeout',
      createdAt: new Date(),
      startedAt: new Date(),
      terminalAt: new Date(),
      updatedAt: new Date(),
    };

    const updateWhereSqls: string[] = [];
    const fakeDb = {
      select() {
        return {
          from() {
            return {
              where() {
                return {
                  async limit() {
                    // Yield so both concurrent callers read the initial failed row before either updates.
                    await new Promise((resolve) => setTimeout(resolve, 10));
                    return [{ ...jobRow }];
                  },
                };
              },
            };
          },
        };
      },
      update() {
        return {
          set(patch: Record<string, unknown>) {
            return {
              where(whereSql: SQL) {
                const compiled = pgDialect.sqlToQuery(whereSql);
                updateWhereSqls.push(compiled.sql);
                return {
                  async returning() {
                    // Enforce atomic compare-and-swap on state === 'failed'.
                    if (
                      jobRow.state !== 'failed' ||
                      !jobRow.remoteId ||
                      jobRow.remoteTerminal ||
                      jobRow.savePending
                    ) {
                      return [];
                    }
                    jobRow = {
                      ...jobRow,
                      state: String(patch.state ?? jobRow.state),
                      stage: String(patch.stage ?? jobRow.stage),
                      inputPayload: (patch.inputPayload as typeof jobRow.inputPayload) ?? jobRow.inputPayload,
                      updatedAt: new Date(),
                    };
                    return [{ ...jobRow }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const enqueued: Array<Record<string, unknown>> = [];
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const { services, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {
        enqueueMediaGenerate: async (_name: string, payload: Record<string, unknown>) => {
          enqueued.push(payload);
          return { id: jobId };
        },
        enqueueRenderExport: async () => ({ id: randomUUID() }),
        renderExport: { getJob: async () => null },
      } as unknown as ApiQueuesPort,
      eventBus: {
        publish: async () => 1,
        subscribe: async () => async () => {},
        getRenderWorkersHealth: async () => [],
      },
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: { NODE_ENV: 'test', APP_TRACKING_ENABLED: '0' },
    });

    const auth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_resume_1',
      email: 'resume@example.test',
      workspaceId,
      externalWorkspaceId: 'ws_ext_resume_1',
      workspaceType: 'personal',
      role: 'owner',
      authMode: 'dev',
      authMethod: 'session_cookie',
      scopes: ['projects:read', 'projects:write'],
    };

    const settled = await Promise.allSettled([
      services.mediaJobs.resumeJob(auth, jobId, 'resume-req-1'),
      services.mediaJobs.resumeJob(auth, jobId, 'resume-req-2'),
    ]);
    await cloudTracking.shutdown({ timeoutMs: 2000 });

    const fulfilled = settled.filter((r) => r.status === 'fulfilled');
    const rejected = settled.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, 'Exactly one concurrent resumeJob call must succeed');
    assert.equal(rejected.length, 1, 'Second concurrent resumeJob call must reject with 409');
    const err = (rejected[0] as PromiseRejectedResult).reason as CloudError;
    assert.equal(err.status, 409);
    assert.equal(enqueued.length, 1, 'Only winning resumeJob call may enqueue media worker job');
    assert.equal((jobRow.inputPayload as { attemptNo?: number }).attemptNo, 2);
    assert.ok(
      updateWhereSqls.every((sqlText) => sqlText.includes('"state"') && sqlText.includes('"remote_id"')),
      'UPDATE jobs WHERE clause must guard on state=failed and active remote_id',
    );
  });

  it('Round 3 Fix 1: publicPreviewRoutes preserves bound this on real GameWebPublishService and MotionWebPublishService instances and never leaks internal storage key UUIDs', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const gameSlug = randomUUID();
    const motionSlug = randomUUID();
    const internalWorkspaceId = '11111111-1111-4111-8111-111111111111';
    const internalUserId = '22222222-2222-4222-8222-222222222222';
    const now = new Date();

    const gamePublicationRow: GamePublication = {
      id: randomUUID(),
      targetKind: 'game',
      gameId: 'game_bound_1',
      title: 'Bound Game',
      workspaceId: internalWorkspaceId,
      ownerId: internalUserId,
      shelfProjectId: null,
      webSdkFallback: null,
      slug: gameSlug,
      status: 'published',
      frozenRevision: 'rev-bound-1',
      version: 1,
      fileCount: 1,
      totalBytes: 64,
      publishedAt: now,
      updatedAt: now,
    };
    const motionPublicationRow: GamePublication = {
      id: randomUUID(),
      targetKind: 'motion',
      gameId: `ws/${internalWorkspaceId}/u/${internalUserId}/project`,
      title: 'Bound Motion',
      workspaceId: internalWorkspaceId,
      ownerId: internalUserId,
      shelfProjectId: null,
      webSdkFallback: null,
      slug: motionSlug,
      status: 'published',
      frozenRevision: 'rev-motion-1',
      version: 1,
      fileCount: 1,
      totalBytes: 64,
      publishedAt: now,
      updatedAt: now,
    };

    const htmlBuf = Buffer.from('<!doctype html><html><body><main>Hello Share</main></body></html>');
    const gameStore: GamePublicationStore = {
      async byGame() { return gamePublicationRow; },
      async bySlug(slug) { return slug === gameSlug ? gamePublicationRow : null; },
      async mutate(_id, fn) { return fn(gamePublicationRow); },
    };
    const motionStore: GamePublicationStore = {
      async byGame() { return motionPublicationRow; },
      async bySlug(slug) { return slug === motionSlug ? motionPublicationRow : null; },
      async mutate(_id, fn) { return fn(motionPublicationRow); },
    };

    const gameService = new GameWebPublishService({
      origin: 'https://share.open-design.ai',
      projects: {} as GameProjectReadPort,
      files: {
        async read() { return htmlBuf; },
        async list() { return ['index.html']; },
      } as unknown as GameBundleFiles,
      store: gameStore,
      cloudTracking,
    });
    const motionService = new MotionWebPublishService({
      origin: 'https://share.open-design.ai',
      store: motionStore,
      storage: {
        async save() {},
        async read() { return htmlBuf; },
      } as never,
      source: async () => ({ title: 'Bound Motion', files: [] }) as never,
      cloudTracking,
    });

    const app = new Hono();
    app.route('/share/game', publicPreviewRoutes('game', gameService, 'https://app.open-design.ai', { cloudTracking }));
    app.route('/share/motion', publicPreviewRoutes('motion', motionService, 'https://app.open-design.ai', { cloudTracking }));

    const gameRes = await app.request(`/share/game/${gameSlug}/index.html`);
    assert.equal(gameRes.status, 200);
    const gameHtml = await gameRes.text();
    assert.match(gameHtml, /__od_track/, 'Real GameWebPublishService instance must inject share tracking script');
    assert.match(gameHtml, /game_bound_1/);

    const motionRes = await app.request(`/share/motion/${motionSlug}/index.html`);
    assert.equal(motionRes.status, 200);
    const motionHtml = await motionRes.text();
    assert.match(motionHtml, /__od_track/, 'Real MotionWebPublishService instance must inject share tracking script');
    assert.match(motionHtml, /"project"/, 'Built-in disk project must emit public workId "project"');
    assert.doesNotMatch(motionHtml, new RegExp(internalWorkspaceId, 'i'), 'Public share HTML must never expose internal workspaceId UUID');
    assert.doesNotMatch(motionHtml, new RegExp(internalUserId, 'i'), 'Public share HTML must never expose internal userId UUID');

    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('OPEND-6932: DesignWebPublishService stamps consistent scenario work_type across share_created, custom-entry share HTML, __od_track, and exportSharesDimension', async () => {
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const projectId = randomUUID();
    const uppercaseId = projectId.toUpperCase();
    const blobs = new Map<string, Buffer>();
    const shareStorage = new MotionShareStorage({
      storage: {
        async putBlobIfAbsent(key, body) {
          const uploaded = !blobs.has(key);
          if (uploaded) blobs.set(key, Buffer.from(body as Uint8Array));
          return { uploaded };
        },
        async headObject(key) {
          const b = blobs.get(key);
          return b ? { contentLength: b.byteLength } : null;
        },
        async getObjectBuffer(key) {
          const b = blobs.get(key);
          if (!b) throw new Error('missing blob');
          return b;
        },
      },
    });
    let savedRow: GamePublication | null = null;
    const designStore: GamePublicationStore = {
      async byGame() { return savedRow; },
      async bySlug(slug) { return savedRow && savedRow.slug === slug ? savedRow : null; },
      async mutate(_id, fn) {
        savedRow = await fn(savedRow);
        return savedRow;
      },
    };
    const designService = new DesignWebPublishService({
      origin: 'https://share.open-design.ai',
      store: designStore,
      storage: shareStorage,
      source: async () => ({
        title: 'Q4 Deck',
        entryPath: 'slides/deck.html',
        workType: 'ppt',
        appOrigin: 'https://app.open-design.ai',
        files: async () => [
          {
            path: 'slides/deck.html',
            size: 64,
            read: async () => Buffer.from('<!doctype html><html><body><h1>Slide 1</h1></body></html>'),
          },
        ],
        resolveAsset: async () => { throw new Error('unused'); },
      }),
      cloudTracking,
    });
    const auth: AuthContext = {
      userId,
      appUserId: 'acct_design_1',
      workspaceId,
      externalWorkspaceId: 'ws_design_1',
      workspaceType: 'personal',
      role: 'owner',
      authMode: 'oidc',
      authMethod: 'session_cookie',
      scopes: ['projects:read', 'projects:write'],
    };

    const published = await designService.change(auth, uppercaseId, 'publish');
    const slug = published.publication.slug;
    assert.ok(slug);
    assert.match(published.url ?? '', /\/share\/design\/[0-9a-f-]+\/slides\/deck\.html$/);

    const app = new Hono();
    app.route('/share/design', publicPreviewRoutes('design', designService, 'https://app.open-design.ai', { cloudTracking }));

    // Synthetic root redirect index.html must NOT inject share tracking snippet, while real entry slides/deck.html MUST inject it with workType="ppt".
    const redirectHtml = await (await app.request(`/share/design/${slug}/index.html`)).text();
    assert.doesNotMatch(redirectHtml, /data-od-tracking-v2="1"/);

    const deckRes = await app.request(`/share/design/${slug}/slides/deck.html`);
    assert.equal(deckRes.status, 200);
    const deckHtml = await deckRes.text();
    assert.match(deckHtml, /data-od-tracking-v2="1"/);
    assert.match(deckHtml, /"workType":"ppt"/);

    const beaconRes = await app.request(`/share/design/${slug}/__od_track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: randomUUID(),
        events: [
          {
            event_id: randomUUID(),
            event_name: 'page_viewed',
            occurred_at: new Date().toISOString(),
            visit_id: randomUUID(),
            properties: { referrer_kind: 'direct', load_ms: 42 },
          },
        ],
      }),
    });
    assert.equal(beaconRes.status, 202);
    await cloudTracking.flush();

    const shareCreated = capture.events.find(e => e.event === 'share_created');
    assert.ok(shareCreated);
    assert.equal(shareCreated.properties.studio, 'design');
    assert.equal(shareCreated.properties.work_type, 'ppt');
    assert.equal(shareCreated.properties.work_id, projectId);

    const pageViewed = capture.events.find(e => e.event === 'page_viewed');
    assert.ok(pageViewed);
    assert.equal(pageViewed.properties.studio, 'design');
    assert.equal(pageViewed.properties.work_type, 'ppt');
    assert.equal(pageViewed.properties.work_id, projectId);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('Round 3 Fix 3: POST /motion-api/tracking drops stale cross-tab account, workspace, and guest/auth mismatch batches', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const capture = createPosthogCapture();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const userA = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_tab_a',
      appUserId: 'acct_tab_a',
      email: 'taba@example.test',
      displayName: 'Tab A',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_tab_a',
      workspaceName: 'Tab A WS',
      role: 'owner',
    });
    const userB = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_tab_b',
      appUserId: 'acct_tab_b',
      email: 'tabb@example.test',
      displayName: 'Tab B',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_tab_b',
      workspaceName: 'Tab B WS',
      role: 'owner',
    });
    const sessionA = await createBrowserSession(store, { userId: userA.user.id, workspaceId: userA.workspace.id });
    const sessionB = await createBrowserSession(store, { userId: userB.user.id, workspaceId: userB.workspace.id });

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://amr-api.open-design.ai/api/auth',
      OIDC_CLIENT_ID: 'openmotion-web',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const { app, cloudTracking } = createApiApp({
      config,
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const deviceId = randomUUID();
    const makeBatch = (extra: Record<string, unknown>) => ({
      device_id: deviceId,
      ...extra,
      events: [
        {
          event_id: randomUUID(),
          event_name: 'element_clicked',
          schema_version: 2,
          occurred_at: new Date().toISOString(),
          emitter: 'client',
          product: 'opendesign',
          surface: 'cloud_web',
          app_version: '2.2.0',
          app_commit: 'abc1234',
          studio: 'game',
          work_type: 'game',
          device_id: deviceId,
          visit_id: randomUUID(),
          locale: 'en-US',
          timezone: 'UTC',
          utc_offset_minutes: 0,
          properties: { page: 'studio', area: 'studio_toolbar', element: 'create' },
        },
      ],
    });

    const postTracking = (cookie: string | null, payload: Record<string, unknown>) =>
      app.request('/motion-api/tracking', {
        method: 'POST',
        headers: {
          Origin: PUBLIC_ORIGIN,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          ...(cookie ? { Cookie: `${SESSION_COOKIE_NAME}=${cookie}` } : {}),
        },
        body: JSON.stringify(payload),
      });

    // 1. Cross-tab account switch: Tab A expected acct_tab_a, cookie is now User B -> drop stale.
    const rAcctMismatch = await postTracking(
      sessionB.token,
      makeBatch({ expected_authenticated: true, expected_account_id: 'acct_tab_a', expected_workspace_id: 'ws_ext_tab_a' }),
    );
    assert.equal(rAcctMismatch.status, 202);
    assert.deepEqual(await rAcctMismatch.json(), {
      ok: true,
      accepted: false,
      acceptedCount: 0,
      dropped_stale_identity: true,
    });

    // 2. Cross-tab workspace switch: Tab A expected ws_ext_other, cookie is ws_ext_tab_a -> drop stale.
    const rWsMismatch = await postTracking(
      sessionA.token,
      makeBatch({ expected_authenticated: true, expected_account_id: 'acct_tab_a', expected_workspace_id: 'ws_ext_other' }),
    );
    assert.equal(rWsMismatch.status, 202);
    assert.equal(((await rWsMismatch.json()) as { dropped_stale_identity?: boolean }).dropped_stale_identity, true);

    // 3. Cross-tab guest -> signed-in transition: Tab A expected unauthenticated, cookie is User B -> drop stale.
    const rGuestToAuth = await postTracking(sessionB.token, makeBatch({ expected_authenticated: false }));
    assert.equal(rGuestToAuth.status, 202);
    assert.equal(((await rGuestToAuth.json()) as { dropped_stale_identity?: boolean }).dropped_stale_identity, true);

    // 4. Cross-tab signed-in -> logged-out transition: Tab A expected authenticated, cookie absent -> drop stale.
    const rAuthToGuest = await postTracking(
      null,
      makeBatch({ expected_authenticated: true, expected_account_id: 'acct_tab_a' }),
    );
    assert.equal(rAuthToGuest.status, 202);
    assert.equal(((await rAuthToGuest.json()) as { dropped_stale_identity?: boolean }).dropped_stale_identity, true);

    // 5. Matching account + workspace succeeds and emits exactly 1 event.
    const rMatch = await postTracking(
      sessionA.token,
      makeBatch({ expected_authenticated: true, expected_account_id: 'acct_tab_a', expected_workspace_id: 'ws_ext_tab_a' }),
    );
    assert.equal(rMatch.status, 202);
    assert.equal(((await rMatch.json()) as { acceptedCount: number }).acceptedCount, 1);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.account_id, 'acct_tab_a');
  });

  it('Round 3 Fix 5: sanitizeSearchQuery redacts all primary credential patterns, Bearer tokens, JWTs, emails, URLs, and Luhn cards', () => {
    const secrets = [
      ['sk', 'live', 'abcdef123456'].join('_'),
      ['pk', 'live', 'abcdef123456'].join('_'),
      ['phc', '1234567890abcdef'].join('_'),
      ['ghp', 'abcdef123456'].join('_'),
      ['github', 'pat', 'abcdef123456'].join('_'),
      ['xoxb', '1234567890', 'abcdef'].join('-'),
      ['AIza', 'SyAbCdEfGhIjKlMnOpQrSt'].join(''),
      ['AKIA', 'IOSFODNN7EXAMPLE'].join(''),
      ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'sigPart999'].join('.'),
      `Bearer ${['tok', 'secret', '9999'].join('_')}`,
      'alice.secret@example.test',
      'https://private.example.test/secret?k=1',
      ['4111', '1111', '1111', '1111'].join('-'),
    ];
    for (const secret of secrets) {
      const cleaned = sanitizeSearchQuery(`find game ${secret} tutorial`);
      assert.ok(cleaned.length <= 100, 'query_text must never exceed 100 chars');
      assert.ok(!cleaned.includes(secret), `sanitizeSearchQuery must redact ${secret.slice(0, 8)}..., got: ${cleaned}`);
      assert.doesNotMatch(cleaned, /sigPart999|secret|example\.test|4111/, `Residual leak in: ${cleaned}`);
    }
  });

  it('Round 3 Fix 6: resolveCloudTrackingActorForOwner recovers account and workspace identity from authStore membership', async () => {
    const store = new InMemoryAuthStore();
    const projected = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_recover_1',
      appUserId: 'acct_recover_1',
      email: 'recover@example.test',
      displayName: 'Recover User',
      avatarUrl: null,
      externalWorkspaceId: 'ws_ext_recover_1',
      workspaceName: 'Recover Team',
      workspaceType: 'team',
      role: 'owner',
    });

    const recovered = await resolveCloudTrackingActorForOwner(store, {
      workspaceId: projected.workspace.id,
      userId: projected.user.id,
    });
    assert.deepEqual(recovered, {
      accountId: 'acct_recover_1',
      externalWorkspaceId: 'ws_ext_recover_1',
      workspaceType: 'team',
      email: 'recover@example.test',
      caller: 'user',
    });

    const missing = await resolveCloudTrackingActorForOwner(store, {
      workspaceId: randomUUID(),
      userId: randomUUID(),
    });
    assert.equal(missing, null);
  });

  it('Round 4 Fix 1 & 3: sanitizeSearchQuery redacts non-ASCII-adjacent secrets and om_pat/pat tokens; inline share script honors GPC-only', async () => {
    const omPat = ['om', 'pat', 'a1b2c3d4', 'x9y8z7w6v5u4t3s2'].join('_');
    const genericPat = ['pat', 'abcdef12'].join('_');
    const skLive = ['sk', 'live', '12345678'].join('_');
    const phcTok = ['phc', '1234567890abcdef'].join('_');
    const bearerTok = `Bearer ${['tok', 'secret', '9999'].join('_')}`;
    const cardNum = ['4111', '1111', '1111', '1111'].join('-');
    // Use Unicode escapes so source file stays strictly ASCII while testing CJK-adjacent tokens.
    const cjkPrefix = '\u6d4b\u8bd5';
    const cjkCases = [
      `${cjkPrefix}${skLive}`,
      `${cjkPrefix}${omPat}`,
      `${cjkPrefix}${genericPat}`,
      `${cjkPrefix}${phcTok}`,
      `${cjkPrefix}${bearerTok}`,
      `${cjkPrefix}${cardNum}`,
    ];
    for (const input of cjkCases) {
      const cleaned = sanitizeSearchQuery(input);
      assert.ok(cleaned.length <= 100);
      assert.doesNotMatch(
        cleaned,
        /12345678|a1b2c3d4|x9y8z7w6|abcdef12|1234567890abcdef|secret|4111/,
        `CJK-adjacent sensitive token must be redacted: ${cleaned}`,
      );
      assert.match(cleaned, /\[redacted\]/, `Expected [redacted] marker in: ${cleaned}`);
    }

    // Inline share script must send ZERO events and mint ZERO visitor IDs when navigator.globalPrivacyControl === true.
    const capture = createPosthogCapture();
    const cloudTracking = createCloudTracking('2.2.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const slug = randomUUID();
    const htmlBuf = Buffer.from('<!doctype html><html><body><a data-od-share-cta href="https://app.open-design.ai/">Remix</a></body></html>');
    const routes = publicPreviewRoutes(
      'game',
      {
        origin: 'https://share.open-design.ai',
        async readShare() { return htmlBuf; },
        async getShareTrackingMeta() { return { workId: 'game_gpc_1', ownerId: 'owner_1' }; },
      },
      'https://app.open-design.ai',
      { cloudTracking },
    );
    const app = new Hono();
    app.route('/share/game', routes);
    const res = await app.request(`/share/game/${slug}/index.html`);
    assert.equal(res.status, 200);
    const html = await res.text();
    const scriptMatch = html.match(/<script data-od-tracking-v2="1">([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch?.[1], 'Expected injected inline share tracking script');

    let fetchCalls = 0;
    let uuidCalls = 0;
    const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    runInNewContext(scriptMatch[1], {
      navigator: { doNotTrack: '0', globalPrivacyControl: true, language: 'en-US' },
      crypto: { randomUUID: () => { uuidCalls += 1; return randomUUID(); } },
      location: { search: '?utm_source=twitter' },
      document: {
        referrer: '',
        readyState: 'complete',
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          (listeners[ev] ??= []).push(fn);
        },
      },
      window: {
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          (listeners[ev] ??= []).push(fn);
        },
      },
      performance: { now: () => 12 },
      fetch: () => {
        fetchCalls += 1;
        return Promise.resolve({ ok: true });
      },
      URL,
      URLSearchParams,
      Date,
      Intl,
    });
    assert.equal(fetchCalls, 0, 'GPC-only share page must send 0 tracking events');
    assert.equal(uuidCalls, 0, 'GPC-only share page must mint 0 device/visit IDs');
    assert.equal(Object.keys(listeners).length, 0, 'GPC-only share page must register 0 tracking listeners');
    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('Round 5 Fix 3: tracking-dimensions supports bounded deterministic keyset pagination for works & shares plus SQL indexes', async () => {
    const migrationSql = await readFile(path.resolve('src/db/migrations/0018_tracking_v2.sql'), 'utf8');
    for (const idxName of [
      'idx_tracking_works_created_work',
      'idx_tracking_works_updated_work',
      'idx_game_web_publications_published_id',
      'idx_game_web_publications_updated_id',
      'idx_wechat_publish_states_uploaded_updated_id',
    ]) {
      assert.match(migrationSql, new RegExp(`CREATE INDEX IF NOT EXISTS "${idxName}"`), `0018_tracking_v2.sql must define ${idxName}`);
    }

    const pgDialect = new PgDialect();
    interface WorkFixture {
      workId: string;
      workType: string;
      studio: string;
      authorAccountId: string | null;
      workspaceId: string | null;
      createMode: string;
      templateId: string | null;
      sourceWorkId: string | null;
      workSubCategory: string | null;
      firstUsableAt: Date | null;
      usableCount: number;
      hasManualEdit: boolean;
      createdAt: Date;
      updatedAt: Date;
    }
    interface WebShareFixture {
      id: string;
      slug: string;
      gameId: string;
      targetKind: string;
      status: 'published' | 'stopped';
      publishedAt: Date;
      updatedAt: Date;
      appUserId: string | null;
      ownerId: string;
      designData?: Record<string, unknown> | null;
    }
    interface WechatShareFixture {
      id: string;
      gameId: string;
      uploadInfo: { at: string; version: string } | null;
      updatedAt: Date;
      appUserId: string | null;
      ownerId: string;
      designData?: Record<string, unknown> | null;
    }

    const recordedQueries: Array<{ table: string; sql: string; limit: number }> = [];
    const buildDimensionMockDb = (fixtures: {
      works: WorkFixture[];
      webShares: WebShareFixture[];
      wechatShares: WechatShareFixture[];
    }): Database => {
      const execute = (
        table: unknown,
        whereExpr: SQL | undefined,
        orderExprs: SQL[],
        limitVal: number,
      ): unknown[] => {
        const whereBuilt = whereExpr ? pgDialect.sqlToQuery(whereExpr) : { sql: '', params: [] as unknown[] };
        const orderSql = orderExprs.map((e) => pgDialect.sqlToQuery(e).sql).join(', ');
        const params = whereBuilt.params;

        const asDate = (v: unknown): number =>
          v instanceof Date ? v.getTime() : new Date(String(v)).getTime();

        if (table === trackingWorks) {
          recordedQueries.push({ table: 'tracking_works', sql: `${whereBuilt.sql} | ${orderSql}`, limit: limitVal });
          const isIncremental = orderSql.includes('"updated_at" asc');
          let list = [...fixtures.works];
          if (isIncremental) {
            if (params.length >= 1) {
              const sinceMs = asDate(params[0]);
              list = list.filter((r) => r.updatedAt.getTime() >= sinceMs);
            }
            if (params.length >= 4) {
              const curTs = asDate(params[1]);
              const curId = String(params[3]);
              list = list.filter(
                (r) =>
                  r.updatedAt.getTime() > curTs ||
                  (r.updatedAt.getTime() === curTs && r.workId > curId),
              );
            }
            list.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.workId < b.workId ? -1 : a.workId > b.workId ? 1 : 0));
          } else {
            if (params.length >= 3) {
              const curTs = asDate(params[0]);
              const curId = String(params[2]);
              list = list.filter(
                (r) =>
                  r.createdAt.getTime() < curTs ||
                  (r.createdAt.getTime() === curTs && r.workId < curId),
              );
            }
            list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.workId > b.workId ? -1 : a.workId < b.workId ? 1 : 0));
          }
          return list.slice(0, limitVal);
        }

        if (table === gameWebPublications) {
          recordedQueries.push({ table: 'game_web_publications', sql: `${whereBuilt.sql} | ${orderSql}`, limit: limitVal });
          const isIncremental = orderSql.includes('"updated_at" asc');
          let list = [...fixtures.webShares];
          if (isIncremental) {
            if (params.length >= 1) {
              const sinceMs = asDate(params[0]);
              list = list.filter((r) => r.updatedAt.getTime() >= sinceMs);
            }
            if (params.length >= 4) {
              const curTs = asDate(params[1]);
              const curId = String(params[3]);
              list = list.filter(
                (r) =>
                  r.updatedAt.getTime() > curTs ||
                  (r.updatedAt.getTime() === curTs && r.id > curId),
              );
            }
            list.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          } else {
            if (params.length >= 3) {
              const curTs = asDate(params[0]);
              const curId = String(params[2]);
              list = list.filter(
                (r) =>
                  r.publishedAt.getTime() < curTs ||
                  (r.publishedAt.getTime() === curTs && r.id < curId),
              );
            }
            list.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || (a.id > b.id ? -1 : a.id < b.id ? 1 : 0));
          }
          return list.slice(0, limitVal);
        }

        if (table === wechatPublishStates) {
          recordedQueries.push({ table: 'wechat_publish_states', sql: `${whereBuilt.sql} | ${orderSql}`, limit: limitVal });
          assert.match(whereBuilt.sql, /"wechat_publish_states"\."upload_info" is not null/i, 'upload_info IS NOT NULL must be pushed into SQL WHERE');
          const isIncremental = orderSql.includes('"updated_at" asc') || whereBuilt.sql.includes('"updated_at" >=');
          let list = fixtures.wechatShares.filter((r) => r.uploadInfo !== null);
          if (isIncremental) {
            if (params.length >= 1) {
              const sinceMs = asDate(params[0]);
              list = list.filter((r) => r.updatedAt.getTime() >= sinceMs);
            }
            if (params.length >= 4) {
              const curTs = asDate(params[1]);
              const curId = String(params[3]);
              list = list.filter(
                (r) =>
                  r.updatedAt.getTime() > curTs ||
                  (r.updatedAt.getTime() === curTs && r.id > curId),
              );
            }
            list.sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          } else {
            if (params.length >= 3) {
              const curTs = asDate(params[0]);
              const curId = String(params[2]);
              list = list.filter(
                (r) =>
                  r.updatedAt.getTime() < curTs ||
                  (r.updatedAt.getTime() === curTs && r.id < curId),
              );
            }
            list.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || (a.id > b.id ? -1 : a.id < b.id ? 1 : 0));
          }
          return list.slice(0, limitVal);
        }

        return [];
      };

      const makeChain = (table: unknown) => {
        let whereExpr: SQL | undefined;
        let orderExprs: SQL[] = [];
        const chain = {
          leftJoin() { return chain; },
          where(expr: SQL) { whereExpr = expr; return chain; },
          orderBy(...exprs: SQL[]) { orderExprs = exprs; return chain; },
          async limit(n: number) { return execute(table, whereExpr, orderExprs, n); },
        };
        return chain;
      };

      return {
        select() {
          return {
            from(table: unknown) {
              return makeChain(table);
            },
          };
        },
      } as unknown as Database;
    };

    const t1 = new Date('2026-04-01T10:00:00.000Z');
    const t2 = new Date('2026-04-02T10:00:00.000Z');
    const t3 = new Date('2026-04-03T10:00:00.000Z');
    const mkWork = (workId: string, createdAt: Date, updatedAt: Date): WorkFixture => ({
      workId,
      workType: 'game',
      studio: 'game',
      authorAccountId: 'acct_dim_1',
      workspaceId: 'ws_ext_dim_1',
      createMode: 'prompt',
      templateId: null,
      sourceWorkId: null,
      workSubCategory: null,
      firstUsableAt: null,
      usableCount: 0,
      hasManualEdit: false,
      createdAt,
      updatedAt,
    });
    const workFixtures: WorkFixture[] = [
      mkWork('work_a', t1, t1),
      mkWork('work_b', t2, t2),
      mkWork('work_c', t2, t2), // Equal timestamp tie-break with work_b & work_d!
      mkWork('work_d', t2, t3),
      mkWork('work_e', t3, t3),
    ];

    const webId1 = '00000000-0000-4000-8000-000000000101';
    const webId2 = '00000000-0000-4000-8000-000000000102';
    const wcId1 = '00000000-0000-4000-8000-000000000201';
    const wcId2 = '00000000-0000-4000-8000-000000000202';
    const wcIdNull = '00000000-0000-4000-8000-000000000299';
    const webFixtures: WebShareFixture[] = [
      { id: webId1, slug: 'slug-1', gameId: 'game-1', targetKind: 'game', status: 'published', publishedAt: t2, updatedAt: t2, appUserId: 'acct_1', ownerId: 'owner_1' },
      { id: webId2, slug: 'slug-2', gameId: 'game-2', targetKind: 'motion', status: 'stopped', publishedAt: t2, updatedAt: t3, appUserId: 'acct_2', ownerId: 'owner_2' },
    ];
    const wechatFixtures: WechatShareFixture[] = [
      { id: wcId1, gameId: 'game-w1', uploadInfo: { at: t2.toISOString(), version: '1.0.0' }, updatedAt: t2, appUserId: 'acct_w1', ownerId: 'owner_w1' },
      { id: wcId2, gameId: 'game-w2', uploadInfo: { at: t2.toISOString(), version: '1.0.1' }, updatedAt: t2, appUserId: 'acct_w2', ownerId: 'owner_w2' },
      { id: wcIdNull, gameId: 'game-null', uploadInfo: null, updatedAt: t3, appUserId: 'acct_null', ownerId: 'owner_null' },
    ];

    const mockDb = buildDimensionMockDb({
      works: workFixtures,
      webShares: webFixtures,
      wechatShares: wechatFixtures,
    });

    // 1. Default limit enforcement (500 -> fetches limit + 1 = 501).
    const defaultWorks = await exportWorksDimension(mockDb);
    assert.equal(defaultWorks.limit, DEFAULT_DIMENSION_EXPORT_LIMIT);
    assert.equal(defaultWorks.has_more, false);
    assert.equal(defaultWorks.next_cursor, null);
    assert.equal(recordedQueries[recordedQueries.length - 1]!.limit, DEFAULT_DIMENSION_EXPORT_LIMIT + 1);

    // 2. Full works multi-page keyset traversal with equal-timestamp tie-breaking (limit=2).
    const collectedFullWorks: string[] = [];
    let worksCursor: string | undefined;
    let worksPages = 0;
    while (true) {
      const page = await exportWorksDimension(mockDb, { limit: 2, ...(worksCursor ? { cursor: worksCursor } : {}) });
      worksPages += 1;
      collectedFullWorks.push(...page.rows.map((r) => r.work_id));
      if (!page.has_more) {
        assert.equal(page.next_cursor, null);
        break;
      }
      assert.ok(page.next_cursor);
      worksCursor = page.next_cursor;
    }
    assert.equal(worksPages, 3);
    assert.deepEqual(collectedFullWorks, ['work_e', 'work_d', 'work_c', 'work_b', 'work_a']);

    // 3. Incremental works traversal with updated_since (updated_at >= t2, ASC tie-break).
    const collectedIncWorks: string[] = [];
    let incWorksCursor: string | undefined;
    while (true) {
      const page = await exportWorksDimension(mockDb, {
        limit: 2,
        updatedSince: t2.toISOString(),
        ...(incWorksCursor ? { cursor: incWorksCursor } : {}),
      });
      collectedIncWorks.push(...page.rows.map((r) => r.work_id));
      if (!page.has_more) {
        assert.equal(page.next_cursor, null);
        break;
      }
      assert.ok(page.next_cursor);
      incWorksCursor = page.next_cursor;
    }
    assert.deepEqual(collectedIncWorks, ['work_b', 'work_c', 'work_d', 'work_e']);

    // 4. Shares 2-phase traversal: EXACT webRows.length === limit boundary (limit=2, 2 web rows + 2 qualifying wechat rows + 1 null uploadInfo).
    const sharesPage1 = await exportSharesDimension(mockDb, { limit: 2 });
    assert.deepEqual(sharesPage1.rows.map((r) => r.share_id), ['slug-2', 'slug-1']);
    assert.equal(sharesPage1.has_more, true, 'exact web boundary must probe wechat and report has_more=true');
    assert.ok(sharesPage1.next_cursor);
    const decodedBoundary = JSON.parse(Buffer.from(sharesPage1.next_cursor, 'base64url').toString('utf8'));
    assert.deepEqual(decodedBoundary, { v: 1, mode: 'full', src: 'wechat', start: true });

    const sharesPage2 = await exportSharesDimension(mockDb, { limit: 2, cursor: sharesPage1.next_cursor });
    assert.deepEqual(sharesPage2.rows.map((r) => r.share_id), ['wechat:game-w2:1.0.1', 'wechat:game-w1:1.0.0']);
    assert.equal(sharesPage2.has_more, false);
    assert.equal(sharesPage2.next_cursor, null);

    // 5. Shares exact web boundary when NO qualifying wechat rows exist (only uploadInfo=null).
    const mockDbNoWechat = buildDimensionMockDb({
      works: [],
      webShares: webFixtures,
      wechatShares: [wechatFixtures[2]!],
    });
    const exactEmptyProbe = await exportSharesDimension(mockDbNoWechat, { limit: 2 });
    assert.deepEqual(exactEmptyProbe.rows.map((r) => r.share_id), ['slug-2', 'slug-1']);
    assert.equal(exactEmptyProbe.has_more, false, 'exact web boundary with zero uploaded wechat rows must return has_more=false');
    assert.equal(exactEmptyProbe.next_cursor, null);

    // 6. Shares partial web page spilling into wechat (limit=3 across 2 web + 2 wechat).
    const spillPage1 = await exportSharesDimension(mockDb, { limit: 3 });
    assert.deepEqual(spillPage1.rows.map((r) => r.share_id), ['slug-2', 'slug-1', 'wechat:game-w2:1.0.1']);
    assert.equal(spillPage1.has_more, true);
    assert.ok(spillPage1.next_cursor);
    const spillPage2 = await exportSharesDimension(mockDb, { limit: 3, cursor: spillPage1.next_cursor });
    assert.deepEqual(spillPage2.rows.map((r) => r.share_id), ['wechat:game-w1:1.0.0']);
    assert.equal(spillPage2.has_more, false);
    assert.equal(spillPage2.next_cursor, null);

    // 7. Shares incremental mode (updated_since=t3 -> only webId2 has updatedAt >= t3; wechat rows at t2 are excluded).
    const incShares = await exportSharesDimension(mockDb, { limit: 5, updatedSince: t3.toISOString() });
    assert.deepEqual(incShares.rows.map((r) => r.share_id), ['slug-2']);
    assert.equal(incShares.has_more, false);
    assert.equal(incShares.next_cursor, null);

    // 7b. Design shares in exportSharesDimension map scenario -> canonical work_type ('ppt' | 'prototype' | 'website' | 'design').
    const designDimDb = buildDimensionMockDb({
      works: [],
      webShares: [
        { id: webId1, slug: 'slug-design-deck', gameId: 'design-deck-1', targetKind: 'design', status: 'published', publishedAt: t2, updatedAt: t2, appUserId: 'acct_1', ownerId: 'owner_1', designData: { scenario: 'deck' } },
        { id: webId2, slug: 'slug-design-orphan', gameId: 'design-orphan-1', targetKind: 'design', status: 'published', publishedAt: t1, updatedAt: t1, appUserId: 'acct_1', ownerId: 'owner_1', designData: null },
      ],
      wechatShares: [],
    });
    const designDimPage = await exportSharesDimension(designDimDb, { limit: 10 });
    assert.deepEqual(
      designDimPage.rows.map((r) => ({ share_id: r.share_id, work_type: r.work_type })),
      [
        { share_id: 'slug-design-deck', work_type: 'ppt' },
        { share_id: 'slug-design-orphan', work_type: 'design' },
      ],
    );

    // 8. HTTP endpoints validate limit/cursor/updated_since with HTTP 400 INVALID_ARGUMENT and return paginated envelope.
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const internalToken = ['tok', 'internal', 'dim', 'pagination', '00000001'].join('_');
    const apiConfig = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      OPENGAME_INTERNAL_API_TOKEN: internalToken,
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });
    const { app, cloudTracking } = createApiApp({
      config: apiConfig,
      db: mockDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
    });
    const authHeaders = { 'x-internal-token': internalToken };

    const okWorksRes = await app.request('/internal/tracking/dimensions/works?limit=2', { headers: authHeaders });
    assert.equal(okWorksRes.status, 200);
    const okWorksBody = (await okWorksRes.json()) as {
      table: string;
      rows: Array<{ work_id: string }>;
      limit: number;
      has_more: boolean;
      next_cursor: string | null;
    };
    assert.equal(okWorksBody.table, 'works');
    assert.equal(okWorksBody.limit, 2);
    assert.equal(okWorksBody.has_more, true);
    assert.ok(okWorksBody.next_cursor);
    assert.deepEqual(okWorksBody.rows.map((r) => r.work_id), ['work_e', 'work_d']);

    const okSharesRes = await app.request('/internal/tracking/dimensions/shares?limit=2', { headers: authHeaders });
    assert.equal(okSharesRes.status, 200);
    const okSharesBody = (await okSharesRes.json()) as {
      table: string;
      rows: Array<{ share_id: string }>;
      limit: number;
      has_more: boolean;
      next_cursor: string | null;
    };
    assert.equal(okSharesBody.table, 'shares');
    assert.equal(okSharesBody.limit, 2);
    assert.equal(okSharesBody.has_more, true);
    assert.ok(okSharesBody.next_cursor);

    const nonUuidSharesCursor = Buffer.from(
      JSON.stringify({ v: 1, mode: 'full', src: 'web', ts: t2.toISOString(), id: 'not-a-uuid' }),
      'utf8',
    ).toString('base64url');
    const badRequests = [
      '/internal/tracking/dimensions/works?limit=0',
      '/internal/tracking/dimensions/works?limit=-1',
      '/internal/tracking/dimensions/works?limit=2001',
      '/internal/tracking/dimensions/works?limit=1.5',
      '/internal/tracking/dimensions/works?limit=abc',
      '/internal/tracking/dimensions/works?limit=',
      '/internal/tracking/dimensions/works?updated_since=not-a-date',
      '/internal/tracking/dimensions/works?updated_since=2026-02-30T00:00:00Z',
      '/internal/tracking/dimensions/works?updated_since=2026-04-01',
      '/internal/tracking/dimensions/works?cursor=!!!bad!!!',
      '/internal/tracking/dimensions/works?cursor=',
      // Mode mismatch: full cursor passed with updated_since.
      `/internal/tracking/dimensions/works?updated_since=${encodeURIComponent(t2.toISOString())}&cursor=${encodeURIComponent(okWorksBody.next_cursor)}`,
      // Cross-table cursor confusion: shares cursor sent to works and works cursor sent to shares.
      `/internal/tracking/dimensions/works?cursor=${encodeURIComponent(okSharesBody.next_cursor)}`,
      `/internal/tracking/dimensions/shares?cursor=${encodeURIComponent(okWorksBody.next_cursor)}`,
      // Non-UUID id in shares cursor must fail 400 instead of 500ing PostgreSQL.
      `/internal/tracking/dimensions/shares?cursor=${encodeURIComponent(nonUuidSharesCursor)}`,
    ];
    for (const url of badRequests) {
      const res = await app.request(url, { headers: authHeaders });
      assert.equal(res.status, 400, `Expected HTTP 400 for ${url}, got ${res.status}`);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'INVALID_ARGUMENT', `Expected INVALID_ARGUMENT for ${url}`);
    }

    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('Round 5 Fix 4: personal-workspace users with null externalWorkspaceId can rate & update Pilot turns without leaking internal workspace UUID', async () => {
    const PUBLIC_ORIGIN = 'https://app.open-design.ai';
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const capture = createPosthogCapture();

    const personalUser = store.seedWorkspace({
      oidcSub: 'sub_personal_null_ext',
      email: 'personal-null@example.test',
      displayName: 'Personal Null Ext',
      role: 'owner',
      name: 'Personal',
    });
    store.users.set(personalUser.user.id, { ...personalUser.user, appUserId: 'acct_personal_null_ext' });
    store.workspaces.set(personalUser.workspace.id, {
      ...personalUser.workspace,
      externalWorkspaceId: null,
      workspaceType: 'personal',
    });

    const teamUserNullExt = store.seedWorkspace({
      oidcSub: 'sub_team_null_ext',
      email: 'team-null@example.test',
      displayName: 'Team Null Ext',
      role: 'owner',
      name: 'Team Unbound',
    });
    store.users.set(teamUserNullExt.user.id, { ...teamUserNullExt.user, appUserId: 'acct_personal_null_ext' });
    store.workspaces.set(teamUserNullExt.workspace.id, {
      ...teamUserNullExt.workspace,
      externalWorkspaceId: null,
      workspaceType: 'team',
    });

    const personalSession = await createBrowserSession(
      store,
      { userId: personalUser.user.id, workspaceId: personalUser.workspace.id },
    );
    const teamSession = await createBrowserSession(
      store,
      { userId: teamUserNullExt.user.id, workspaceId: teamUserNullExt.workspace.id },
    );

    const chatId = 'chat_personal_null_ext';
    const personalTurnId = 'og-turn:chat_personal_null_ext:req-1';
    const teamNullWsTurnId = 'og-turn:chat_personal_null_ext:req-team';
    const pilotFeedbackId = `turn:acct_personal_null_ext:${chatId}:${personalTurnId}`;
    const insertedRows: Array<Record<string, unknown>> = [];

    const fakeDb = {
      select() {
        return {
          from(table: unknown) {
            return {
              where(expr: SQL) {
                const { params } = new PgDialect().sqlToQuery(expr);
                const lookupKey = String(params[0] ?? '');
                return {
                  async limit() {
                    if (table === trackingTurnRuns) {
                      if (lookupKey === personalTurnId) {
                        return [{
                          chatId,
                          accountId: 'acct_personal_null_ext',
                          workspaceId: null,
                          workspaceType: 'personal',
                        }];
                      }
                      if (lookupKey === teamNullWsTurnId) {
                        return [{
                          chatId,
                          accountId: 'acct_personal_null_ext',
                          workspaceId: null,
                          workspaceType: 'team',
                        }];
                      }
                      return [];
                    }
                    if (table === workFeedback) {
                      if (lookupKey === pilotFeedbackId) {
                        return [{
                          accountId: 'acct_personal_null_ext',
                          workspaceId: null,
                          feedbackScene: 'turn',
                          workId: null,
                          turnId: personalTurnId,
                          exportId: null,
                        }];
                      }
                      return [];
                    }
                    return [];
                  },
                };
              },
            };
          },
        };
      },
      insert() {
        return {
          values(row: Record<string, unknown>) {
            return {
              onConflictDoUpdate() {
                return {
                  async returning() {
                    insertedRows.push(row);
                    return [{ feedbackId: String(row.feedbackId ?? '') }];
                  },
                };
              },
            };
          },
        };
      },
    } as unknown as Database;

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    const { app, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: store,
      authCache: cache,
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const postFeedback = (token: string, body: Record<string, unknown>) =>
      app.request('/motion-api/feedback', {
        method: 'POST',
        headers: {
          Origin: PUBLIC_ORIGIN,
          'content-type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify(body),
      });

    // 1. Personal workspace user with externalWorkspaceId=null rating & updating Pilot-originated feedback -> 201!
    const rRate = await postFeedback(personalSession.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId,
      turnId: personalTurnId,
    });
    assert.equal(rRate.status, 201);

    const rUpdate = await postFeedback(personalSession.token, {
      feedbackId: pilotFeedbackId,
      feedbackScene: 'turn',
      action: 'update',
      rating: 'positive',
      chatId,
      turnId: personalTurnId,
    });
    assert.equal(rUpdate.status, 201);

    // 2. Team workspace caller with externalWorkspaceId=null MUST still receive 403 on null-workspace turn!
    const rTeamCaller = await postFeedback(teamSession.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId,
      turnId: personalTurnId,
    });
    assert.equal(rTeamCaller.status, 403);

    // 3. Personal workspace caller MUST still receive 403 when turnRow.workspaceType is 'team'!
    const rTeamTurn = await postFeedback(personalSession.token, {
      feedbackScene: 'turn',
      action: 'rate',
      rating: 'negative',
      chatId,
      turnId: teamNullWsTurnId,
    });
    assert.equal(rTeamTurn.status, 403);

    await cloudTracking.shutdown({ timeoutMs: 2000 });

    assert.equal(insertedRows.length, 2);
    assert.equal(insertedRows[0]!.workspaceId, null, 'persisted work_feedback.workspace_id must stay null (never internal DB workspace UUID)');
    assert.equal(insertedRows[1]!.workspaceId, null, 'updated work_feedback.workspace_id must stay null');
    assert.equal(capture.events.length, 2);
    for (const ev of capture.events) {
      assert.notEqual(
        ev.properties.workspace_id,
        personalUser.workspace.id,
        'internal DB workspace UUID must never leak to PostHog workspace_id',
      );
      assert.equal(ev.properties.workspace_id ?? null, null);
    }
  });
});

describe('local-agent UTM attribution for Cloud URLs', () => {
  it('resolves canonical mainstream agents, preserves emerging agent slugs, and rejects PII/secrets', () => {
    assert.equal(resolveLocalAgentUtmCampaign('claude-code/1.2.0'), 'claude');
    assert.equal(resolveLocalAgentUtmCampaign('Codex CLI'), 'codex');
    assert.equal(resolveLocalAgentUtmCampaign('WorkBuddy Desktop'), 'workbuddy');
    assert.equal(resolveLocalAgentUtmCampaign('cursor'), 'cursor');
    assert.equal(resolveLocalAgentUtmCampaign('OpenCode'), 'opencode');
    assert.equal(resolveLocalAgentUtmCampaign('antigravity-ide'), 'antigravity');
    assert.equal(resolveLocalAgentUtmCampaign('Windsurf'), 'windsurf');
    assert.equal(resolveLocalAgentUtmCampaign('CodeBuddy-CLI'), 'codebuddy-cli');
    assert.equal(resolveLocalAgentUtmCampaign('Trae Agent'), 'trae_agent');
    assert.equal(resolveLocalAgentUtmCampaign(''), 'other');
    assert.equal(resolveLocalAgentUtmCampaign(null), 'other');
    assert.equal(resolveLocalAgentUtmCampaign(undefined), 'other');
    assert.equal(resolveLocalAgentUtmCampaign('user@example.com'), 'other');
    assert.equal(resolveLocalAgentUtmCampaign('https://evil.example/agent'), 'other');
    assert.equal(resolveLocalAgentUtmCampaign('sk-1234567890abcdef1234567890'), 'other');
  });

  it('appends UTM params to absolute and relative URLs while preserving hashes and caller-owned utm_source', () => {
    const editorTagged = appendLocalAgentUtm('https://apps.open-design.ai/editor/p1?session=s1&embed=1#project/p1', {
      clientName: 'WorkBuddy/1.0',
      medium: 'mcp',
      content: 'motion_editor',
    });
    const parsedEditor = new URL(editorTagged);
    assert.equal(parsedEditor.pathname, '/editor/p1');
    assert.equal(parsedEditor.hash, '#project/p1');
    assert.equal(parsedEditor.searchParams.get('session'), 's1');
    assert.equal(parsedEditor.searchParams.get('embed'), '1');
    assert.equal(parsedEditor.searchParams.get('utm_source'), 'local_agent');
    assert.equal(parsedEditor.searchParams.get('utm_medium'), 'mcp');
    assert.equal(parsedEditor.searchParams.get('utm_campaign'), 'workbuddy');
    assert.equal(parsedEditor.searchParams.get('utm_content'), 'motion_editor');

    const relativeTagged = appendLocalAgentUtm('/mcp-setup?host=mcp', {
      clientName: 'workbuddy',
      medium: 'connect_guide',
      content: 'connect_guide',
    });
    assert.equal(
      relativeTagged,
      '/mcp-setup?host=mcp&utm_source=local_agent&utm_medium=connect_guide&utm_campaign=workbuddy&utm_content=connect_guide',
    );

    const existingForeign = 'https://apps.open-design.ai/explore?utm_source=twitter&utm_campaign=launch';
    assert.equal(
      appendLocalAgentUtm(existingForeign, {
        clientName: 'codex',
        medium: 'mcp',
        content: 'explore',
      }),
      existingForeign,
    );
  });

  it('tags external MCP preview URLs with client identity while excluding internal pilot_turn and web callers', async () => {
    assert.deepEqual(
      resolveExternalMcpUtm(
        { authMethod: 'oauth_bearer', entry: 'mcp', clientId: 'oauth-client-1' },
        { clientName: 'WorkBuddy' },
        'motion_editor',
      ),
      { clientName: 'WorkBuddy', medium: 'mcp', content: 'motion_editor' },
    );
    assert.equal(
      resolveExternalMcpUtm(
        { authMethod: 'pilot_turn', entry: 'mcp', clientId: 'pilot' },
        { clientName: 'codex' },
        'motion_editor',
      ),
      undefined,
    );
    assert.equal(
      resolveExternalMcpUtm(
        { authMethod: 'session_cookie', entry: 'web', clientId: null },
        undefined,
        'templates',
      ),
      undefined,
    );

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });
    const fakeProject = {
      id: randomUUID(),
      sessionId: randomUUID(),
      revision: 'rev-1',
      currentVersionId: 'ver-1',
    };
    const ports = createMcpDomainPorts({
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as never,
      config,
      runtimeRoot: process.cwd(),
      authStore: new InMemoryAuthStore(),
      workspace: {
        getCatalog: async () => ({ activeId: fakeProject.id }),
        getProject: async () => fakeProject,
        selectProject: async () => fakeProject,
      } as never,
      history: {} as never,
      files: {} as never,
      assets: {} as never,
      assetNames: {} as never,
      exports: {} as never,
      workRounds: {} as never,
      archives: {} as never,
      catalog: {} as never,
      importAssets: {} as never,
      gateway: new MockModelGateway(),
      mediaJobs: {} as never,
    });
    const dispatcher = new McpToolDispatcher(config, ports);
    const externalAuth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      role: 'editor',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
      authMode: 'oidc',
      authMethod: 'oauth_bearer',
      entry: 'mcp',
      clientId: 'oauth-fallback',
    };
    const pilotAuth: AuthContext = {
      ...externalAuth,
      authMethod: 'pilot_turn',
    };

    const extTemplates = await dispatcher.dispatch(
      'openmotion_open_preview',
      { target: 'templates' },
      { auth: externalAuth, clientName: 'WorkBuddy', supportsMcpAppsUi: false },
    );
    assert.equal(extTemplates.isError, undefined);
    const extTemplatesUrl = new URL(String(extTemplates.structuredContent?.previewUrl ?? ''));
    assert.equal(extTemplatesUrl.searchParams.get('utm_source'), 'local_agent');
    assert.equal(extTemplatesUrl.searchParams.get('utm_medium'), 'mcp');
    assert.equal(extTemplatesUrl.searchParams.get('utm_campaign'), 'workbuddy');
    assert.equal(extTemplatesUrl.searchParams.get('utm_content'), 'templates');

    const extProject = await dispatcher.dispatch(
      'openmotion_open_preview',
      { projectId: fakeProject.id },
      { auth: externalAuth, clientName: 'claude-code', supportsMcpAppsUi: false },
    );
    assert.equal(extProject.isError, undefined, JSON.stringify(extProject));
    const extProjectPreviewUrl = new URL(String(extProject.structuredContent?.previewUrl ?? ''));
    const extProjectSessionUrl = new URL(String(extProject.structuredContent?.sessionUrl ?? ''));
    assert.equal(extProjectPreviewUrl.searchParams.get('utm_source'), 'local_agent');
    assert.equal(extProjectPreviewUrl.searchParams.get('utm_campaign'), 'claude');
    assert.equal(extProjectPreviewUrl.searchParams.get('utm_content'), 'motion_editor');
    assert.equal(extProjectPreviewUrl.hash, `#project/${fakeProject.id}`);
    assert.equal(extProjectSessionUrl.searchParams.get('utm_campaign'), 'claude');

    const pilotProject = await dispatcher.dispatch(
      'openmotion_open_preview',
      { projectId: fakeProject.id },
      { auth: pilotAuth, clientName: 'pilot', supportsMcpAppsUi: false },
    );
    assert.equal(pilotProject.isError, undefined);
    const pilotProjectUrl = new URL(String(pilotProject.structuredContent?.previewUrl ?? ''));
    assert.equal(pilotProjectUrl.searchParams.get('utm_source'), null);
    assert.equal(pilotProjectUrl.searchParams.get('utm_campaign'), null);
  });

  it('redirects /connect/guide HTML visits to /mcp-setup with local-agent UTM while preserving host and caller UTM', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });
    const { app } = createApiApp({
      config,
      db: {} as Database,
      storage: {} as StoragePort,
      queues: { enqueueRender: async () => ({ jobId: 'j1' }), enqueueMediaGenerate: async () => ({ jobId: 'j2' }) } as unknown as ApiQueuesPort,
      eventBus: { publish: async () => {} } as unknown as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
    });

    const codexRes = await app.request('/connect/guide?host=codex', {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    assert.equal(codexRes.status, 302);
    assert.equal(
      codexRes.headers.get('location'),
      '/mcp-setup?host=codex&utm_source=local_agent&utm_medium=connect_guide&utm_campaign=codex&utm_content=connect_guide',
    );

    const workbuddyRes = await app.request('/connect/guide?host=workbuddy', {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    assert.equal(workbuddyRes.status, 302);
    assert.equal(
      workbuddyRes.headers.get('location'),
      '/mcp-setup?host=codex&utm_source=local_agent&utm_medium=connect_guide&utm_campaign=workbuddy&utm_content=connect_guide',
    );

    const foreignUtmRes = await app.request('/connect/guide?host=codex&utm_source=partner&utm_campaign=q4', {
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
    assert.equal(foreignUtmRes.status, 302);
    assert.equal(
      foreignUtmRes.headers.get('location'),
      '/mcp-setup?host=codex&utm_source=partner&utm_campaign=q4',
    );
  });
});

describe('OpenDesign Tracking v2 -- Backend Coverage & Attribution Regression Suite', () => {
  it('joins oauthClients.clientName during OAuth verification and resolves client_app instead of other', async () => {
    const store = new InMemoryAuthStore();
    const { user, workspace } = await store.upsertOidcUserAndWorkspace({
      oidcSub: 'oauth-client-name-sub',
      email: 'mcp@example.com',
      displayName: 'MCP Dev',
    });
    await store.createOAuthClient({
      clientId: 'om_client_abc123def456',
      clientSecretHash: null,
      clientName: 'Claude Code',
      redirectUris: ['http://127.0.0.1:4321/cb'],
      grantTypes: ['authorization_code'],
      tokenEndpointAuthMethod: 'none',
    });
    const rawToken = `om_oat_${'a'.repeat(48)}`;
    const { createHash } = await import('node:crypto');
    await store.createOAuthToken({
      clientId: 'om_client_abc123def456',
      userId: user.id,
      workspaceId: workspace.id,
      accessTokenHash: createHash('sha256').update(rawToken).digest('hex'),
      refreshTokenHash: null,
      scope: 'projects:read projects:write mcp:tools',
      resource: 'https://apps.open-design.ai/mcp',
      accessExpiresAt: new Date(Date.now() + 600_000),
      refreshExpiresAt: null,
    });

    const verified = await verifyOAuthAccessToken(store, rawToken, {
      expectedResource: 'https://apps.open-design.ai/mcp',
      authMode: 'oidc',
    });
    assert.ok(verified);
    assert.equal(verified.clientId, 'om_client_abc123def456');
    assert.equal(verified.clientName, 'Claude Code');
    assert.equal(resolveAuthClientAppRaw(verified), 'Claude Code');
    assert.equal(resolveAuthClientAppRaw(verified, 'Cursor'), 'Cursor');
    assert.equal(
      resolveAuthClientAppRaw({ clientId: 'om_client_fallback', clientName: null }),
      'om_client_fallback',
    );

    // Missing client row must never break token verification
    store.oauthClients.delete('om_client_abc123def456');
    const verifiedWithoutClient = await verifyOAuthAccessToken(store, rawToken, {
      expectedResource: 'https://apps.open-design.ai/mcp',
      authMode: 'oidc',
    });
    assert.ok(verifiedWithoutClient);
    assert.equal(verifiedWithoutClient.clientName, null);
    assert.equal(resolveAuthClientAppRaw(verifiedWithoutClient), 'om_client_abc123def456');
  });

  it('propagates ref_share_id and resolves OAuth clientName on Motion duplicate, template clone, and session artifact routes', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('1.0.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const milestones = new WorkUsableMilestoneService();
    const oauthAuth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      appUserId: 'usr_motion_ref_1',
      externalWorkspaceId: 'ws_ext_motion_1',
      workspaceType: 'personal',
      role: 'editor',
      scopes: ['projects:read', 'projects:write'],
      authMode: 'oidc',
      authMethod: 'oauth_bearer',
      entry: 'mcp',
      clientId: 'om_client_opaque_999',
      clientName: 'Cursor',
    };

    const dupProjectId = randomUUID();
    const dupSessionId = randomUUID();
    const projectsApp = createProjectsRouter({
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      assetNames: {} as never,
      workRounds: {} as never,
      archives: {
        duplicateProject: async () => ({
          projectId: dupProjectId,
          sessionId: dupSessionId,
          title: 'Remix Copy',
          revision: 'rev-1',
          replayed: false,
        }),
      } as never,
      cloudTracking: tracking,
      workUsableMilestones: milestones,
      resolveAuth: () => oauthAuth,
    });
    const dupRes = await projectsApp.request('/motion-api/projects/proj_src_1/duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refShareId: 'share_ref_dup_1', requestId: 'req-dup-1' }),
    });
    assert.equal(dupRes.status, 201);

    const cloneProjectId = randomUUID();
    const cloneSessionId = randomUUID();
    const catalogApp = createCatalogRoutes({
      catalog: {
        cloneTemplateToProject: async () => ({
          projectId: cloneProjectId,
          sessionId: cloneSessionId,
          title: 'Cloned Template',
          templateId: 'tpl_intro_1',
          revision: 'rev-2',
          versionId: 'ver-1',
          versionNumber: 1,
          replayed: false,
        }),
      } as never,
      basePath: '/motion-api',
      cloudTracking: tracking,
      workUsableMilestones: milestones,
      getAuthContext: () => oauthAuth,
    });
    const cloneRes = await catalogApp.request('/motion-api/templates/tpl_intro_1/clone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refShareId: 'share_ref_clone_1', requestId: 'req-clone-1' }),
    });
    assert.equal(cloneRes.status, 201);

    const artifactProjectId = randomUUID();
    const existingSessionId = randomUUID();
    const sessionsApp = createSessionsRouter({
      workspace: {
        getSession: async () => ({
          id: existingSessionId,
          title: 'My Session',
          templateId: null,
          artifacts: [],
        }),
        createProject: async () => ({
          projectId: artifactProjectId,
          sessionId: existingSessionId,
          title: 'Session Video',
          revision: 'rev-3',
          versionId: 'ver-2',
          versionNumber: 1,
          replayed: false,
        }),
      } as never,
      cloudTracking: tracking,
      workUsableMilestones: milestones,
      resolveAuth: () => oauthAuth,
    });
    const artRes = await sessionsApp.request(`/motion-api/sessions/${existingSessionId}/artifacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Session Video',
        prompt: 'Make a launch video',
        refShareId: 'share_ref_session_1',
        requestId: 'req-art-1',
      }),
    });
    assert.equal(artRes.status, 201);

    await tracking.flush();
    const createdEvents = capture.events.filter((e) => e.event === 'work_created');
    assert.equal(createdEvents.length, 3);
    assert.equal(createdEvents[0]?.properties.ref_share_id, 'share_ref_dup_1');
    assert.equal(createdEvents[0]?.properties.client_app, 'cursor');
    assert.equal(createdEvents[1]?.properties.ref_share_id, 'share_ref_clone_1');
    assert.equal(createdEvents[1]?.properties.client_app, 'cursor');
    assert.equal(createdEvents[2]?.properties.ref_share_id, 'share_ref_session_1');
    assert.equal(createdEvents[2]?.properties.client_app, 'cursor');
  });

  it('emits generation_finished on 100-job workspace queued cap 429 before throwing', async () => {
    const capture = createPosthogCapture();
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });

    let selectCallCount = 0;
    const fakeDb = {
      select: () => ({
        from: () => ({
          where: () => {
            selectCallCount += 1;
            if (selectCallCount === 1) {
              return { limit: async () => [] };
            }
            return Promise.resolve(Array.from({ length: 100 }, (_, i) => ({ id: `job_${i}` })));
          },
        }),
      }),
    } as unknown as Database;

    const { services, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {
        enqueueRender: async () => ({ jobId: 'j1' }),
        enqueueMediaGenerate: async () => ({ jobId: 'j2' }),
      } as unknown as ApiQueuesPort,
      eventBus: { publish: async () => {} } as unknown as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
      disableWelcomeBootstrap: true,
    });

    const auth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      appUserId: 'usr_cap_429',
      externalWorkspaceId: 'ws_cap_429',
      workspaceType: 'personal',
      role: 'editor',
      scopes: ['media:generate'],
      authMode: 'oidc',
      authMethod: 'oauth_bearer',
      entry: 'mcp',
      clientId: 'om_client_opaque_cap',
      clientName: 'Codex CLI',
    };

    await assert.rejects(
      () =>
        services.mediaJobs.submitGeneration(auth, {
          modality: 'image',
          model: 'opendesign:flux-pro',
          prompt: 'A neon arcade cabinet',
          requestId: 'req_cap_429',
        }),
      (err: unknown) => err instanceof CloudError && err.code === 'RATE_LIMITED' && err.status === 429,
    );

    await cloudTracking.flush();
    const genEvent = capture.events.find((e) => e.event === 'generation_finished');
    assert.ok(genEvent);
    assert.equal(genEvent.properties.outcome, 'failure');
    assert.equal(genEvent.properties.failure_stage, 'queue');
    assert.equal(genEvent.properties.failure_code, 'rate_limited');
    assert.equal(genEvent.properties.failure_category, 'user');
    assert.equal(genEvent.properties.duration_ms, 0);
    assert.equal(genEvent.properties.attempt_no, 1);
    assert.equal(genEvent.properties.client_app, 'codex');
  });

  it('tracks OpenDesign media billing refusals as user failures', () => {
    for (const code of [
      'quota_exceeded', 'billing_past_due', 'insufficient_credits', 'credits_exhausted', 'payment_required',
      'subscription_past_due', 'payment_method_required',
    ]) {
      assert.deepEqual(classifyMediaGenerationFailure(code, 'generating'), {
        failureStage: 'upstream', failureCode: 'insufficient_balance', failureCategory: 'user',
      }, code);
    }
  });

  it('classifies AMR entitlement, user vs upstream concurrency, invalid_input, and auth codes accurately', () => {
    for (const rateCode of [
      'tier_limit_exceeded',
      'video_concurrency_limit_exceeded',
      'CONCURRENCY_LIMIT',
      'TIER_LIMIT',
    ]) {
      const classified = classifyMediaGenerationFailure(rateCode, 'generating');
      assert.equal(classified.failureCode, 'rate_limited', `expected rate_limited for ${rateCode}`);
      assert.equal(classified.failureCategory, 'user', `expected user category for ${rateCode}`);
    }

    for (const upstreamRateCode of [
      'provider_concurrency_exceeded',
      'upstream_rate_limited',
      'rate_limited',
      'too_many_requests',
    ]) {
      const classified = classifyMediaGenerationFailure(upstreamRateCode, 'generating');
      assert.equal(classified.failureCode, 'rate_limited', `expected rate_limited for ${upstreamRateCode}`);
      assert.equal(classified.failureCategory, 'upstream', `expected upstream category for ${upstreamRateCode}`);
    }

    const uncoded429 = classifyMediaGenerationFailure('provider_error', 'generating', false, {
      upstreamCode: 'http_429',
    });
    assert.equal(uncoded429.failureCode, 'rate_limited');
    assert.equal(uncoded429.failureCategory, 'upstream');

    for (const invalidCode of ['invalid_request', 'INVALID_ARGUMENT', 'asset_too_large']) {
      const classified = classifyMediaGenerationFailure(invalidCode, 'generating');
      assert.equal(classified.failureCode, 'invalid_input', `expected invalid_input for ${invalidCode}`);
      assert.equal(classified.failureCategory, 'product', `expected product category for ${invalidCode}`);
    }

    for (const authCode of ['invalid_api_key', 'unauthorized', 'forbidden_api_key']) {
      const classified = classifyMediaGenerationFailure(authCode, 'generating');
      assert.equal(classified.failureCode, 'internal_error', `expected internal_error for ${authCode}`);
      assert.equal(classified.failureCategory, 'infra', `expected infra category for ${authCode}`);
    }

    const downloadFail = classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', 'download');
    assert.equal(downloadFail.failureStage, 'download');
    assert.equal(downloadFail.failureCode, 'download_failed');
    assert.equal(downloadFail.failureCategory, 'infra');

    const storageDuringDownload = classifyMediaGenerationFailure('STORAGE_ERROR', 'download');
    assert.equal(storageDuringDownload.failureStage, 'download');
    assert.equal(storageDuringDownload.failureCode, 'storage_failed');
    assert.equal(storageDuringDownload.failureCategory, 'infra');

    const explicitUpstreamOverSavePending = classifyMediaGenerationFailure('provider_error', 'upstream', true);
    assert.equal(explicitUpstreamOverSavePending.failureStage, 'upstream');
    assert.equal(explicitUpstreamOverSavePending.failureCode, 'upstream_error');
    assert.equal(explicitUpstreamOverSavePending.failureCategory, 'upstream');

    const explicitTimeoutOverSavePending = classifyMediaGenerationFailure('UPSTREAM_TIMEOUT', 'upstream', true);
    assert.equal(explicitTimeoutOverSavePending.failureStage, 'upstream');
    assert.equal(explicitTimeoutOverSavePending.failureCode, 'upstream_timeout');
    assert.equal(explicitTimeoutOverSavePending.failureCategory, 'upstream');

    const fallbackSavePending = classifyMediaGenerationFailure('MEDIA_GENERATE_FAILED', undefined, true);
    assert.equal(fallbackSavePending.failureStage, 'save');
    assert.equal(fallbackSavePending.failureCode, 'storage_failed');
    assert.equal(fallbackSavePending.failureCategory, 'infra');

    for (const entitlementCode of [
      'tier_model_not_entitled',
      'tier_request_kind_not_entitled',
      'model_access_denied',
      'NOT_ENTITLED',
      'MODEL_ACCESS_DENIED',
    ]) {
      const classified = classifyMediaGenerationFailure(entitlementCode, 'generating');
      assert.equal(classified.failureCode, 'entitlement_required', `expected entitlement_required for ${entitlementCode}`);
      assert.equal(classified.failureCategory, 'user', `expected user category for ${entitlementCode}`);
    }

    assert.equal(normalizeToolName('generate_media'), 'media_generate');
  });

  it('validates generation_finished upstream_error_code contract constraints', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('1.0.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const ok = tracking.trackGenerationFinished(
      {
        accountId: 'acc_diag_1',
        workspaceId: 'ws_diag_1',
        workspaceType: 'personal',
        studio: 'motion',
        workType: 'none',
        surface: 'cloud_web',
        traceId: 'trace_diag_1',
      },
      {
        generation_id: 'gen_diag_1',
        attempt_no: 1,
        modality: 'image',
        model_id: 'nano-banana-3-lite',
        model_provider: 'opendesign_gateway',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'failure',
        failure_stage: 'upstream',
        failure_code: 'upstream_error',
        failure_category: 'upstream',
        upstream_error_code: 'http_502',
        duration_ms: 1200,
      },
    );
    assert.equal(ok, true);

    const rejectedFreeText = tracking.trackGenerationFinished(
      {
        accountId: 'acc_diag_1',
        workspaceId: 'ws_diag_1',
        workspaceType: 'personal',
        studio: 'motion',
        workType: 'none',
        surface: 'cloud_web',
        traceId: 'trace_diag_2',
      },
      {
        generation_id: 'gen_diag_2',
        attempt_no: 1,
        modality: 'image',
        model_id: 'nano-banana-3-lite',
        model_provider: 'opendesign_gateway',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'failure',
        failure_stage: 'upstream',
        failure_code: 'upstream_error',
        failure_category: 'upstream',
        upstream_error_code: 'not valid free text with spaces',
        duration_ms: 1200,
      },
    );
    assert.equal(rejectedFreeText, false);

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.upstream_error_code, 'http_502');
  });

  it('tracks Motion archive export (HTTP + MCP) and archive import with work_created and export_finished', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('1.0.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const milestones = new WorkUsableMilestoneService();
    const auth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      appUserId: 'usr_arch_1',
      externalWorkspaceId: 'ws_arch_1',
      workspaceType: 'personal',
      role: 'editor',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
      authMode: 'oidc',
      authMethod: 'oauth_bearer',
      entry: 'mcp',
      clientId: 'om_client_opaque_arch',
      clientName: 'Windsurf',
    };
    const exportedWorkId = randomUUID();
    const importedWorkId = randomUUID();
    const importedSessionId = randomUUID();

    const mockArchives = {
      exportProjects: async (_auth: AuthContext, input: { projectIds?: string[] }) => {
        if (input.projectIds?.[0] === 'bad_project') {
          throw new CloudError('NOT_FOUND', 'Project not found', { status: 404, applied: false });
        }
        return {
          archiveId: randomUUID(),
          filename: 'bundle.zip',
          bytes: 1024,
          sha256: 'a'.repeat(64),
          downloadUrl: '/motion-api/project-archives/x/file',
          projects: [
            {
              projectId: exportedWorkId,
              title: 'Demo',
              folder: 'demo',
              revision: 'rev-1',
              fileCount: 2,
              bytes: 1024,
            },
          ],
          skippedProjectIds: [],
          replayed: false,
        };
      },
      importProjects: async () => ({
        imported: [
          {
            projectId: importedWorkId,
            sessionId: importedSessionId,
            title: 'Imported Motion',
            revision: 'rev-1',
            versionId: randomUUID(),
            fileCount: 3,
          },
        ],
        totalFiles: 3,
        totalBytes: 2048,
        replayed: false,
      }),
    };

    const archivesApp = createArchivesRouter({
      archives: mockArchives as never,
      cloudTracking: tracking,
      workUsableMilestones: milestones,
      resolveAuth: () => auth,
    });

    const exportOk = await archivesApp.request('/motion-api/project-archives/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'arch-exp-ok', projectIds: [exportedWorkId] }),
    });
    assert.equal(exportOk.status, 200);

    const exportFail = await archivesApp.request('/motion-api/project-archives/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'arch-exp-fail', projectIds: ['bad_project'] }),
    });
    assert.equal(exportFail.status, 404);

    const importOk = await archivesApp.request('/motion-api/project-archives/import?requestId=arch-imp-ok', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: new Uint8Array([0x50, 0x4b, 0x05, 0x06]),
    });
    assert.equal(importOk.status, 201);

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });
    const ports = createMcpDomainPorts({
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as never,
      config,
      runtimeRoot: process.cwd(),
      authStore: new InMemoryAuthStore(),
      workspace: {} as never,
      history: {} as never,
      files: {} as never,
      assets: {} as never,
      assetNames: {} as never,
      exports: {} as never,
      workRounds: {} as never,
      archives: mockArchives as never,
      catalog: {} as never,
      importAssets: {} as never,
      gateway: new MockModelGateway(),
      mediaJobs: {} as never,
      cloudTracking: tracking,
      workUsableMilestones: milestones,
    });
    const dispatcher = new McpToolDispatcher(config, ports, { cloudTracking: tracking });
    const mcpExport = await dispatcher.dispatch(
      'openmotion_project_archive',
      { action: 'export', requestId: 'mcp-arch-exp-1', projectIds: [exportedWorkId] },
      { auth, supportsMcpAppsUi: false },
    );
    assert.equal(mcpExport.isError, undefined);

    await tracking.flush();
    const exportsEmitted = capture.events.filter((e) => e.event === 'export_finished');
    assert.equal(exportsEmitted.length, 3);
    assert.equal(exportsEmitted[0]?.properties.format, 'source_zip');
    assert.equal(exportsEmitted[0]?.properties.outcome, 'success');
    assert.equal(exportsEmitted[0]?.properties.has_manual_edit, false);
    assert.equal(exportsEmitted[0]?.properties.client_app, 'windsurf');
    assert.equal(exportsEmitted[1]?.properties.outcome, 'failure');
    assert.equal(exportsEmitted[1]?.properties.failure_stage, 'validation');
    assert.equal(exportsEmitted[1]?.properties.failure_code, 'invalid_project');
    assert.equal(exportsEmitted[2]?.properties.format, 'source_zip');
    assert.equal(exportsEmitted[2]?.properties.outcome, 'success');
    assert.equal(exportsEmitted[2]?.properties.client_app, 'windsurf');

    const importsEmitted = capture.events.filter((e) => e.event === 'work_created');
    assert.equal(importsEmitted.length, 1);
    assert.equal(importsEmitted[0]?.properties.work_id, importedWorkId);
    assert.equal(importsEmitted[0]?.properties.create_mode, 'import');
    assert.equal(importsEmitted[0]?.properties.client_app, 'windsurf');
  });

  it('maps all game channel export formats and tracks HTTP OAuth + MCP game export_finished', async () => {
    assert.equal(mapGameChannelExportFormat('wechat'), 'wechat_package');
    assert.equal(mapGameChannelExportFormat('wechat_minigame'), 'wechat_package');
    assert.equal(mapGameChannelExportFormat('douyin'), 'douyin_minigame');
    assert.equal(mapGameChannelExportFormat('douyin_minigame'), 'douyin_minigame');
    assert.equal(mapGameChannelExportFormat('taptap'), 'taptap');
    assert.equal(mapGameChannelExportFormat('playgama'), 'playgama');
    assert.equal(mapGameChannelExportFormat('openpaas'), 'openpaas');
    assert.equal(mapGameChannelExportFormat('playable'), 'playable_ad');
    assert.equal(mapGameChannelExportFormat('zip'), 'source_zip');
    assert.equal(mapGameChannelExportFormat('custom_html'), 'html_bundle');

    const capture = createPosthogCapture();
    const tracking = createCloudTracking('1.0.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const oauthAuth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      appUserId: 'usr_game_exp_1',
      externalWorkspaceId: 'ws_game_exp_1',
      workspaceType: 'personal',
      role: 'editor',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
      authMode: 'oidc',
      authMethod: 'oauth_bearer',
      entry: 'mcp',
      clientId: 'om_client_opaque_game',
      clientName: 'Claude Desktop',
    };
    const fakeGame = {
      id: 'game-export-1',
      title: 'Space Dash',
      description: 'Arcade runner',
      genre: 'arcade',
      style: '2d',
      status: 'ready',
      updatedAt: new Date().toISOString(),
      workspaceId: oauthAuth.workspaceId,
      ownerUserId: oauthAuth.userId,
      shelfProjectId: null,
      playableAd: false,
    };
    const indexHtml = Buffer.from('<!doctype html><html><body><canvas id="game"></canvas></body></html>');
    let failExportOnce = false;
    const fakeGameFiles = {
      shelf: null,
      inspect: async () => ({ revision: 'rev-game-1', fileCount: 1, totalBytes: indexHtml.length }),
      exportEntries: async () => {
        if (failExportOnce) {
          throw new CloudError('STORAGE_ERROR', 'Simulated shelf read failure', { status: 500, applied: false });
        }
        return { entries: [{ name: 'index.html', data: indexHtml }], port: false };
      },
      export: async () => new Uint8Array([0x50, 0x4b, 0x05, 0x06]),
    };
    const fakePublicationService = {
      project: async () => fakeGame,
      files: fakeGameFiles,
    } as unknown as GameWebPublishService;

    const router = gameFileRoutes(
      fakePublicationService,
      async (c, next) => {
        c.set('auth', oauthAuth);
        await next();
      },
      { cloudTracking: tracking },
    );
    const httpExportRes = await router.request('/game-export-1/export?format=douyin_minigame');
    assert.equal(httpExportRes.status, 200);

    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
      APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    });
    const dispatcher = new McpToolDispatcher(
      config,
      { gamePublication: fakePublicationService },
      { cloudTracking: tracking },
    );

    const mcpOk = await dispatcher.dispatch(
      'openmotion_assets_use',
      {
        action: 'web_publish',
        webPublish: {
          targetKind: 'game',
          targetId: fakeGame.id,
          command: 'export',
          format: 'taptap',
        },
      },
      { auth: oauthAuth, supportsMcpAppsUi: false },
    );
    assert.equal(mcpOk.isError, undefined, JSON.stringify(mcpOk));

    failExportOnce = true;
    const mcpBad = await dispatcher.dispatch(
      'openmotion_assets_use',
      {
        action: 'web_publish',
        webPublish: {
          targetKind: 'game',
          targetId: fakeGame.id,
          command: 'export',
          format: 'playgama',
        },
      },
      { auth: oauthAuth, supportsMcpAppsUi: false },
    );
    failExportOnce = false;
    assert.equal(mcpBad.isError, true);

    await tracking.flush();
    const exportEvents = capture.events.filter((e) => e.event === 'export_finished');
    assert.equal(exportEvents.length, 3);
    assert.equal(exportEvents[0]?.properties.format, 'douyin_minigame');
    assert.equal(exportEvents[0]?.properties.surface, 'external_mcp');
    assert.equal(exportEvents[0]?.properties.caller, 'external_client');
    assert.equal(exportEvents[0]?.properties.client_app, 'claude');

    assert.equal(exportEvents[1]?.properties.format, 'taptap');
    assert.equal(exportEvents[1]?.properties.outcome, 'success');
    assert.equal(exportEvents[1]?.properties.caller, 'external_client');
    assert.equal(exportEvents[1]?.properties.client_app, 'claude');

    assert.equal(exportEvents[2]?.properties.format, 'playgama');
    assert.equal(exportEvents[2]?.properties.outcome, 'failure');
    assert.equal(exportEvents[2]?.properties.failure_stage, 'package');
    assert.equal(exportEvents[2]?.properties.failure_code, 'package_failed');
    assert.equal(exportEvents[2]?.properties.caller, 'external_client');
    assert.equal(exportEvents[2]?.properties.client_app, 'claude');
  });

  it('passes external MCP trackingActor with OAuth clientName to refreshGameDelivery', async () => {
    let receivedRefreshActor: CloudTrackingBridgeActor | undefined;
    const extWorkspaceId = '11111111-1111-4111-8111-111111111111';
    const extUserId = '22222222-2222-4222-8222-222222222222';
    const extTool = createExternalGameTool({
      projects: {
        getProject: async () => ({
          id: 'ext-game-1',
          title: 'My Game',
          status: 'draft',
          updatedAt: new Date().toISOString(),
          workspaceId: extWorkspaceId,
          ownerUserId: extUserId,
          shelfProjectId: 'shelf-proj-1',
        }),
        searchProjects: async () => [],
      } as never,
      createOwnedGame: async () => ({ projectId: 'ext-game-1', versionId: 'rev-0' }),
      refreshGameDelivery: async (_owner, _gameId, actor) => {
        receivedRefreshActor = actor;
      },
      shelf: {
        commit: async () => ({ revision: 'rev-1' }),
      } as never,
      appOrigin: 'https://apps.open-design.ai',
      publication: {} as never,
    });
    await extTool(
      {
        workspaceId: extWorkspaceId,
        userId: extUserId,
        appUserId: 'usr_ext_game_1',
        externalWorkspaceId: 'ws_ext_game_1',
        workspaceType: 'personal',
        role: 'editor',
        scopes: ['projects:read', 'projects:write'],
        authMode: 'oidc',
        authMethod: 'oauth_bearer',
        entry: 'mcp',
        clientId: 'om_client_opaque_game_1',
        clientName: 'Cursor',
      },
      'opendesign_file_write',
      {
        studio: 'game',
        action: 'write',
        projectId: 'ext-game-1',
        expectedVersionId: 'rev-0',
        requestId: 'req-write-1',
        files: [{ path: 'index.html', content: '<!doctype html><html></html>' }],
      },
    );
    assert.equal(receivedRefreshActor?.caller, 'external_client');
    assert.equal(receivedRefreshActor?.clientApp, 'cursor');
  });

  it('provisions K8s tracking CronJobs with kustomization registration and zero-trust NetworkPolicy rules', async () => {
    const [reconcileYaml, labelYaml, kustomizationYaml, netPolYaml] = await Promise.all([
      readFile(path.resolve('deploy/k8s/tracking-reconcile-cronjob.yaml'), 'utf8'),
      readFile(path.resolve('deploy/k8s/tracking-label-cronjob.yaml'), 'utf8'),
      readFile(path.resolve('deploy/k8s/kustomization.yaml'), 'utf8'),
      readFile(path.resolve('deploy/k8s/networkpolicy.yaml'), 'utf8'),
    ]);

    assert.match(reconcileYaml, /kind:\s*CronJob/);
    assert.match(reconcileYaml, /image:\s*ghcr\.io\/nexu-io\/openmotion-api:latest/);
    assert.match(reconcileYaml, /schedule:\s*"\*\/15 \* \* \* \*"/);
    assert.match(reconcileYaml, /http:\/\/openmotion-api\/internal\/tracking\/reconcile-lost/);
    assert.match(reconcileYaml, /AbortSignal\.timeout\(60000\)/);
    assert.match(reconcileYaml, /OPENDESIGN_INTERNAL_API_TOKEN/);
    assert.match(reconcileYaml, /OPENGAME_INTERNAL_API_TOKEN/);
    assert.match(reconcileYaml, /optional:\s*true/);

    assert.match(labelYaml, /kind:\s*CronJob/);
    assert.match(labelYaml, /image:\s*ghcr\.io\/nexu-io\/openmotion-api:latest/);
    assert.match(labelYaml, /schedule:\s*"0 3 \* \* \*"/);
    assert.match(labelYaml, /http:\/\/openmotion-api\/internal\/tracking\/label-turns/);
    assert.match(labelYaml, /AbortSignal\.timeout\(60000\)/);
    assert.match(labelYaml, /OPENDESIGN_INTERNAL_API_TOKEN/);
    assert.match(labelYaml, /OPENGAME_INTERNAL_API_TOKEN/);
    assert.match(labelYaml, /optional:\s*true/);

    assert.match(kustomizationYaml, /tracking-reconcile-cronjob\.yaml/);
    assert.match(kustomizationYaml, /tracking-label-cronjob\.yaml/);

    assert.match(
      netPolYaml,
      /name:\s*openmotion-api[\s\S]*?app\.kubernetes\.io\/component:\s*tracking-cron[\s\S]*?port:\s*4173/,
    );
    assert.match(
      netPolYaml,
      /name:\s*openmotion-tracking-cron[\s\S]*?port:\s*53[\s\S]*?app\.kubernetes\.io\/name:\s*openmotion-api[\s\S]*?port:\s*4173/,
    );
  });

  it('resolves app_commit past empty K8s ConfigMap strings to baked build-info and inherits server app_commit for client 0000000 payloads', async () => {
    assert.equal(resolveCloudTrackingAppCommit({ APP_COMMIT: 'AbCdEf123456' }, 'deadbee'), 'abcdef1');
    assert.equal(resolveCloudTrackingAppCommit({ APP_COMMIT: '', GIT_COMMIT: '1234567890abcdef' }, 'deadbee'), '1234567');
    assert.equal(resolveCloudTrackingAppCommit({ APP_COMMIT: '   ' }, 'deadbee'), 'deadbee');
    assert.equal(resolveCloudTrackingAppCommit({ APP_COMMIT: 'not-a-sha' }, 'deadbee'), '0000000');
    assert.equal(resolveCloudTrackingAppCommit({}, null), '0000000');

    const [servicesDockerfile, standaloneDockerfile, containerWorkflow] = await Promise.all([
      readFile(path.resolve('deploy/Dockerfile.services'), 'utf8'),
      readFile(path.resolve('deploy/Dockerfile'), 'utf8'),
      readFile(path.resolve('.github/workflows/container-images.yml'), 'utf8'),
    ]);
    assert.match(servicesDockerfile, /ARG APP_COMMIT=/);
    assert.match(servicesDockerfile, /shared\/build-info\.json/);
    assert.match(standaloneDockerfile, /ARG APP_COMMIT=/);
    assert.match(standaloneDockerfile, /shared\/build-info\.json/);
    assert.match(containerWorkflow, /APP_COMMIT=\$\{\{\s*github\.sha\s*\}\}/);

    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '2.0.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_test_valid_key',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'test',
        APP_TRACKING_TEST_RUN_ID: '55555555-5555-4555-8555-555555555555',
        APP_COMMIT: '',
        GIT_COMMIT: 'f701d27840',
      },
      { posthogFetch: capture.fetchFn },
    );
    assert.equal(tracking.browserConfig().appCommit, 'f701d27');
    const accepted = tracking.acceptBrowserBatch(
      {
        device_id: randomUUID(),
        events: [
          {
            event_id: randomUUID(),
            event_name: 'page_viewed',
            schema_version: 2,
            occurred_at: new Date().toISOString(),
            emitter: 'client',
            surface: 'cloud_web',
            studio: 'none',
            work_type: 'none',
            app_commit: '0000000',
            visit_id: randomUUID(),
            properties: { page: 'explore', scene: 'gallery' },
          },
        ],
      },
      { host: 'opengame-cloud.powerformer.net', surface: 'cloud_web' },
    );
    assert.equal(accepted, 1);
    await tracking.flush();
    assert.equal(capture.events.length, 1);
    assert.equal(capture.events[0]!.properties.app_commit, 'f701d27');
    assert.equal(capture.events[0]!.properties.$insert_id, capture.events[0]!.uuid);
  });
});

describe('OpenDesign Tracking v2 — R6 Collector $insert_id, Clock-Skew Clamp & capability_id Normalization', () => {
  it('sets properties.$insert_id equal to event_id across client, server, and offline events including 5xx requeue retries', async () => {
    const attempts: CapturedPosthogEvent[][] = [];
    let callCount = 0;
    const posthogFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: CapturedPosthogEvent[] };
      attempts.push(parsed.batch ?? []);
      if (callCount === 1) {
        return new Response('transient upstream failure', { status: 503 });
      }
      return Response.json({ status: 1 });
    };

    const tracking = createCloudTracking('2.3.0', baseTestEnv(), { posthogFetch });
    const deviceId = randomUUID();
    const visitId = randomUUID();
    const clientEventId = randomUUID();

    assert.equal(
      tracking.acceptBrowserBatch(
        {
          device_id: deviceId,
          events: [
            {
              event_name: 'page_viewed',
              event_id: clientEventId,
              occurred_at: new Date().toISOString(),
              visit_id: visitId,
              properties: { page: 'explore', scene: 'gallery' },
            },
          ],
        },
        { host: 'app.open-design.ai' },
      ),
      1,
    );

    assert.equal(
      tracking.trackWorkCreated(
        {
          accountId: 'acct_r6_1',
          workspaceId: 'ws_ext_r6_1',
          workspaceType: 'personal',
          studio: 'game',
          workType: 'game',
          surface: 'cloud_web',
        },
        { work_id: 'work_r6_insert_id', create_mode: 'brief', caller: 'user' },
      ),
      true,
    );

    const offlineOccurredAt = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    assert.equal(
      tracking.trackTurnLabeled(
        {
          anonymousKey: `anon_${'a'.repeat(32)}`,
          workspaceType: 'personal',
          studio: 'game',
          workType: 'game',
          surface: 'cloud_web',
        },
        {
          turn_id: 'turn_r6_insert_id',
          chat_id: 'chat_r6_insert_id',
          work_id: 'work_r6_insert_id',
          intent_stage: 'new_build',
          is_correction: false,
          failure_type: 'none',
          has_unmet_template_need: false,
          label_version: 'v2.0',
          label_model_id: 'labeler-test',
          sample_reason: 'random_sample',
          sample_weight: 10,
        },
        { occurredAt: offlineOccurredAt },
      ),
      true,
    );

    await tracking.flush({ timeoutMs: 2000 });
    await tracking.shutdown({ timeoutMs: 2000 });

    assert.equal(attempts.length, 2, '503 requeue should trigger a second batch attempt with identical records');
    const [firstAttempt, retryAttempt] = attempts;
    assert.equal(firstAttempt!.length, 3);
    assert.equal(retryAttempt!.length, 3);

    const emitters = retryAttempt!.map((evt) => evt.properties.emitter).sort();
    assert.deepEqual(emitters, ['client', 'offline', 'server']);

    for (let i = 0; i < 3; i += 1) {
      const firstEvt = firstAttempt![i]!;
      const retryEvt = retryAttempt![i]!;
      assert.equal(firstEvt.properties.$insert_id, firstEvt.uuid);
      assert.equal(firstEvt.properties.$insert_id, firstEvt.properties.event_id);
      assert.equal(retryEvt.properties.$insert_id, firstEvt.properties.$insert_id);
      assert.equal(retryEvt.properties.$geoip_disable, true);
    }
    assert.equal(
      retryAttempt!.find((evt) => evt.event === 'page_viewed')!.properties.$insert_id,
      clientEventId,
    );
    assert.equal(
      retryAttempt!.find((evt) => evt.event === 'work_created')!.properties.$insert_id,
      deterministicV2EventId('work_created', 'work_r6_insert_id'),
    );
    assert.equal(
      retryAttempt!.find((evt) => evt.event === 'turn_labeled')!.properties.$insert_id,
      deterministicV2EventId('turn_labeled', 'turn_r6_insert_id', 'v2.0'),
    );
  });

  it('clamps skewed client occurred_at timestamps to received_at while preserving within-window timestamps and offline/server history', async () => {
    const receivedAt = new Date('2026-12-13T12:00:00.000Z');
    const receivedIso = receivedAt.toISOString();

    // Unit boundary tests on clampClientOccurredAt
    const exactPastBoundary = new Date(receivedAt.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const justPastBoundary = new Date(receivedAt.getTime() - 24 * 60 * 60 * 1000 - 1).toISOString();
    const exactFutureBoundary = new Date(receivedAt.getTime() + 60_000).toISOString();
    const justFutureBoundary = new Date(receivedAt.getTime() + 60_001).toISOString();
    const minusFiveMin = new Date(receivedAt.getTime() - 5 * 60_000).toISOString();
    const plusThirtySec = new Date(receivedAt.getTime() + 30_000).toISOString();

    assert.equal(clampClientOccurredAt(exactPastBoundary, receivedAt), exactPastBoundary);
    assert.equal(clampClientOccurredAt(exactFutureBoundary, receivedAt), exactFutureBoundary);
    assert.equal(clampClientOccurredAt(minusFiveMin, receivedAt), minusFiveMin);
    assert.equal(clampClientOccurredAt(plusThirtySec, receivedAt), plusThirtySec);
    assert.equal(clampClientOccurredAt('2026-12-13T19:55:00+08:00', receivedAt), '2026-12-13T11:55:00.000Z');

    assert.equal(clampClientOccurredAt(justPastBoundary, receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt(justFutureBoundary, receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('2026-12-13T12:10:00.000Z', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('2035-01-01T00:00:00.000Z', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('2026-12-11T11:59:59.000Z', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('1970-01-01T00:00:00.000Z', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt(undefined, receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('   ', receivedAt), receivedIso);
    assert.equal(clampClientOccurredAt('not-a-timestamp', receivedAt), receivedIso);

    // End-to-end collector tests: client batch clamping vs offline & server historical timestamp exemption
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.3.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const deviceId = randomUUID();
    const visitId = randomUUID();
    const nowMs = Date.now();
    const validPastTs = new Date(nowMs - 5 * 60_000).toISOString();
    const validFutureTs = new Date(nowMs + 30_000).toISOString();
    const futureSkewTs = new Date(nowMs + 10 * 60_000).toISOString();
    const extremePastTs = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString();
    const offline36hTs = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString();
    const serverLost36hTs = new Date(nowMs - 36 * 60 * 60 * 1000).toISOString();

    const accepted = tracking.acceptBrowserBatch(
      {
        device_id: deviceId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: validPastTs,
            visit_id: visitId,
            properties: { page: 'explore', scene: 'gallery' },
          },
          {
            event_name: 'element_viewed',
            event_id: randomUUID(),
            occurred_at: validFutureTs,
            visit_id: visitId,
            properties: { page: 'explore', area: 'hero', element: 'banner' },
          },
          {
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: futureSkewTs,
            visit_id: visitId,
            properties: { page: 'explore', area: 'hero', element: 'cta_primary', option_value: 'primary' },
          },
          {
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: extremePastTs,
            visit_id: visitId,
            properties: { page: 'explore', area: 'hero', element: 'cta_secondary', option_value: 'manual' },
          },
          {
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: 'not-a-valid-date',
            visit_id: visitId,
            properties: { page: 'explore', area: 'hero', element: 'dismiss', option_value: 'close_button' },
          },
        ],
      },
      { host: 'app.open-design.ai' },
    );
    assert.equal(accepted, 5);

    assert.equal(
      tracking.trackTurnLabeled(
        {
          anonymousKey: `anon_${'b'.repeat(32)}`,
          workspaceType: 'personal',
          studio: 'design',
          workType: 'ppt',
          surface: 'cloud_web',
        },
        {
          turn_id: 'turn_r6_skew_offline',
          chat_id: 'chat_r6_skew_offline',
          intent_stage: 'revise',
          is_correction: false,
          failure_type: 'none',
          has_unmet_template_need: false,
          label_version: 'v2.0',
          label_model_id: 'labeler-test',
          sample_reason: 'random_sample',
          sample_weight: 5,
        },
        { occurredAt: offline36hTs },
      ),
      true,
    );

    assert.equal(
      tracking.trackGenerationFinished(
        {
          accountId: 'acct_r6_skew',
          workspaceId: 'ws_ext_r6_skew',
          workspaceType: 'personal',
          studio: 'motion',
          workType: 'motion',
          surface: 'cloud_web',
          traceId: randomUUID(),
        },
        {
          generation_id: 'gen_r6_lost_36h',
          attempt_no: 1,
          modality: 'video',
          model_id: 'happywan/happywan-lite',
          model_provider: 'happywan',
          billing_route: 'platform',
          caller: 'user',
          outcome: 'lost',
          duration_ms: 90_000,
        },
        { occurredAt: serverLost36hTs },
      ),
      true,
    );

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 7);

    const [validPastEvt, validFutureEvt, futureSkewEvt, extremePastEvt, invalidTsEvt, offlineEvt, serverLostEvt] =
      capture.events;

    // Within-window client timestamps remain exact and preserve intra-batch ordering
    assert.equal(validPastEvt!.timestamp, validPastTs);
    assert.equal(validPastEvt!.properties.occurred_at, validPastTs);
    assert.equal(validFutureEvt!.timestamp, validFutureTs);
    assert.equal(validFutureEvt!.properties.occurred_at, validFutureTs);
    assert.ok(Date.parse(validPastEvt!.timestamp) < Date.parse(validFutureEvt!.timestamp));

    // Skewed/invalid client timestamps clamp cleanly to received_at
    assert.equal(futureSkewEvt!.timestamp, futureSkewEvt!.properties.received_at);
    assert.equal(futureSkewEvt!.properties.occurred_at, futureSkewEvt!.properties.received_at);
    assert.equal(extremePastEvt!.timestamp, extremePastEvt!.properties.received_at);
    assert.equal(extremePastEvt!.properties.occurred_at, extremePastEvt!.properties.received_at);
    assert.equal(invalidTsEvt!.timestamp, invalidTsEvt!.properties.received_at);
    assert.equal(invalidTsEvt!.properties.occurred_at, invalidTsEvt!.properties.received_at);

    // Offline turn_labeled and server historical events stay untouched
    assert.equal(offlineEvt!.event, 'turn_labeled');
    assert.equal(offlineEvt!.timestamp, offline36hTs);
    assert.equal(offlineEvt!.properties.occurred_at, offline36hTs);
    assert.notEqual(offlineEvt!.properties.occurred_at, offlineEvt!.properties.received_at);

    assert.equal(serverLostEvt!.event, 'generation_finished');
    assert.equal(serverLostEvt!.timestamp, serverLost36hTs);
    assert.equal(serverLostEvt!.properties.occurred_at, serverLost36hTs);
  });

  it('normalizes kebab-case and mixed-case capability_id to snake_case in sanitizeV2CapabilityId and trackGenerationFinished', async () => {
    assert.equal(sanitizeV2CapabilityId('text-to-image'), 'text_to_image');
    assert.equal(sanitizeV2CapabilityId('3d-asset'), '3d_asset');
    assert.equal(sanitizeV2CapabilityId('3d-world'), '3d_world');
    assert.equal(sanitizeV2CapabilityId('sound-effects'), 'sound_effects');
    assert.equal(sanitizeV2CapabilityId('Text-To-Image'), 'text_to_image');
    assert.equal(sanitizeV2CapabilityId('3D-Asset'), '3d_asset');
    assert.equal(sanitizeV2CapabilityId('IMAGE.TO.VIDEO'), 'image_to_video');
    assert.equal(sanitizeV2CapabilityId('  audio--music__v2  '), 'audio_music_v2');
    assert.equal(sanitizeV2CapabilityId('audio_music'), 'audio_music');
    assert.equal(sanitizeV2CapabilityId('a'.repeat(64)), 'a'.repeat(64));

    // Reject empty, over-length, invalid punctuation/whitespace, URLs, emails, and secrets
    assert.equal(sanitizeV2CapabilityId(undefined), undefined);
    assert.equal(sanitizeV2CapabilityId(null), undefined);
    assert.equal(sanitizeV2CapabilityId(''), undefined);
    assert.equal(sanitizeV2CapabilityId('   '), undefined);
    assert.equal(sanitizeV2CapabilityId('---'), undefined);
    assert.equal(sanitizeV2CapabilityId('a'.repeat(65)), undefined);
    assert.equal(sanitizeV2CapabilityId('has space'), undefined);
    assert.equal(sanitizeV2CapabilityId('bad/slash'), undefined);
    assert.equal(sanitizeV2CapabilityId('https://evil.test/cap'), undefined);
    assert.equal(sanitizeV2CapabilityId('www.example.com'), undefined);
    assert.equal(sanitizeV2CapabilityId('user@example.com'), undefined);
    assert.equal(sanitizeV2CapabilityId(['sk', 'live', '1234567890abcdef'].join('_')), undefined);

    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.3.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const actor = {
      accountId: 'acct_r6_cap',
      workspaceId: 'ws_ext_r6_cap',
      workspaceType: 'personal' as const,
      studio: 'game' as const,
      workType: 'game' as const,
      surface: 'cloud_web' as const,
    };

    const rawProps = {
      generation_id: 'gen_r6_cap_1',
      attempt_no: 1,
      modality: 'image' as const,
      model_id: 'google/imagen-4',
      model_provider: 'google',
      capability_id: 'text-to-image',
      billing_route: 'platform' as const,
      caller: 'own_agent' as const,
      outcome: 'success' as const,
      duration_ms: 1200,
    };
    assert.equal(tracking.trackGenerationFinished(actor, rawProps), true);
    assert.equal(rawProps.capability_id, 'text-to-image', 'caller props object must not be mutated');

    assert.equal(
      tracking.trackGenerationFinished(actor, {
        ...rawProps,
        generation_id: 'gen_r6_cap_2',
        modality: '3d',
        capability_id: '3D-Asset',
      }),
      true,
    );
    assert.equal(
      tracking.trackGenerationFinished(actor, {
        ...rawProps,
        generation_id: 'gen_r6_cap_3',
        modality: 'audio',
        capability_id: 'Sound-Effects',
      }),
      true,
    );
    assert.equal(
      tracking.trackGenerationFinished(actor, {
        generation_id: 'gen_r6_cap_omitted',
        attempt_no: 1,
        modality: 'image',
        model_id: 'google/imagen-4',
        model_provider: 'google',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'success',
        duration_ms: 900,
      }),
      true,
    );
    assert.equal(
      tracking.trackGenerationFinished(actor, {
        ...rawProps,
        generation_id: 'gen_r6_cap_invalid',
        capability_id: 'https://evil.test/leak?email=a@b.com',
      }),
      true,
    );

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 5);

    const byGenId = new Map(capture.events.map((evt) => [String(evt.properties.generation_id), evt]));
    assert.equal(byGenId.get('gen_r6_cap_1')!.properties.capability_id, 'text_to_image');
    assert.equal(byGenId.get('gen_r6_cap_2')!.properties.capability_id, '3d_asset');
    assert.equal(byGenId.get('gen_r6_cap_3')!.properties.capability_id, 'sound_effects');
    assert.equal('capability_id' in byGenId.get('gen_r6_cap_omitted')!.properties, false);
    assert.equal('capability_id' in byGenId.get('gen_r6_cap_invalid')!.properties, false);

    for (const evt of capture.events) {
      assert.equal(evt.properties.$insert_id, evt.uuid);
      const flat = Object.fromEntries(
        Object.entries(evt.properties).filter(([k]) => !k.startsWith('$')),
      );
      const check = validateV2Event(flat);
      assert.equal(check.ok, true, `unexpected validation error: ${check.errors.join('; ')}`);
    }
  });

  it('exposes clarityProjectId in browserConfig without activating v2 tracking when only PUBLIC_CLARITY_PROJECT_ID is configured', () => {
    const tracking = createCloudTracking('1.0.0', {
      NODE_ENV: 'production',
      APP_TRACKING_ENV: 'production',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      PUBLIC_CLARITY_PROJECT_ID: 'og123456',
    });

    assert.equal(tracking.isEnabled(), false);
    assert.equal(tracking.isPosthogEnabled(), false);
    assert.equal(tracking.isTracertEnabled(), false);
    const browserCfg = tracking.browserConfig();
    assert.equal(browserCfg.clarityProjectId, 'og123456');
    assert.equal(browserCfg.posthogEnabled, false);
    assert.equal(browserCfg.tracert, null);
    assert.equal(tracking.acceptBrowserBatch({ events: [] }), 0);

    const disabledTracking = createCloudTracking('1.0.0', {
      NODE_ENV: 'production',
      APP_TRACKING_ENV: 'production',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      PUBLIC_CLARITY_PROJECT_ID: 'off',
    });
    assert.equal(disabledTracking.isEnabled(), false);
    assert.equal(disabledTracking.browserConfig().clarityProjectId, undefined);
  });

  it('mirrors only accepted external browser events and counts bounded drops without changing callbacks', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const drops: string[] = [];
    const tracking = createCloudTracking('1.0.0', baseTestEnv({ APP_TRACKING_INTERNAL_ACCOUNTS: 'acct_internal_only' }), {
      posthogFetch: capture.fetchFn,
      onDroppedEvent: reason => drops.push(reason),
    });
    const page = {
      event_name: 'page_viewed', device_id: randomUUID(), visit_id: randomUUID(), properties: { page: 'home' },
    };
    const external = { ...page, event_id: randomUUID() };
    assert.equal(tracking.acceptBrowserBatch([external, external]), 1);
    assert.equal(tracking.acceptBrowserBatch([page], { accountId: 'acct_internal_only' }), 1);
    assert.equal(tracking.acceptBrowserBatch([page], { userAgent: 'Googlebot/2.1' }), 1);
    assert.equal(tracking.acceptBrowserBatch([page], { isSynthetic: true }), 1);
    assert.equal(tracking.acceptBrowserBatch([
      { event_name: 'untrusted-browser-event' },
      { ...page, visit_id: undefined },
      { ...page, properties: { page: 'unknown-page-value' } },
      { ...page, account_id: 'spoofed' },
    ]), 0);
    assert.equal(tracking.trackWorkCreated({}, { work_id: 'work_no_id', create_mode: 'brief', caller: 'user' }), false);
    await tracking.shutdown();
    assert.equal(capture.events.length, 4);
    assert.deepEqual(drops, [
      'non_v2_client_event', 'missing_client_device_or_visit_id', 'validation_failed',
      'client_spoofed_identity_key', 'missing_distinct_id',
    ]);
    const text = await metricsRegistry.metrics();
    assert.ok(text.includes('opengame_tracking_v2_events_total{event_name="page_viewed",emitter="client",surface="cloud_web"} 1\n'));
    for (const [reason, eventName] of [
      ['other', 'other'], ['missing_client_device_or_visit_id', 'page_viewed'], ['validation_failed', 'page_viewed'],
      ['other', 'page_viewed'], ['missing_distinct_id', 'work_created'],
    ]) {
      assert.ok(text.includes(`opengame_tracking_v2_dropped_total{reason="${reason}",event_name="${eventName}"} 1\n`));
    }
    assert.doesNotMatch(text, /untrusted-browser-event/);
  });

  it('counts blocked production batches and capture errors without losing accepted events', async t => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    t.mock.method(TracertNode.prototype, 'capture', () => { throw new Error('capture failed'); });
    const tracking = createCloudTracking('1.0.0', baseTestEnv({
      APP_TRACKING_ENV: 'production', APP_PUBLIC_ORIGIN: 'https://open-design.ai', APP_TRACERT_SPM_A: '3',
    }), { posthogFetch: capture.fetchFn, prodHostAllowlist: ['open-design.ai'] });
    const page = { event_name: 'page_viewed', device_id: randomUUID(), visit_id: randomUUID(), properties: { page: 'home' } };
    assert.equal(tracking.acceptBrowserBatch([page], { origin: 'https://blocked.example' }), 0);
    assert.equal(tracking.acceptBrowserBatch([page], { origin: 'https://open-design.ai' }), 1);
    await tracking.shutdown();
    assert.equal(capture.events.length, 1);
    const text = await metricsRegistry.metrics();
    assert.ok(text.includes('opengame_tracking_v2_dropped_total{reason="prod_host_not_allowlisted",event_name="other"} 1\n'));
    assert.ok(text.includes('opengame_tracking_v2_dropped_total{reason="tracert_capture_error",event_name="page_viewed"} 1\n'));
    assert.ok(text.includes('opengame_tracking_v2_events_total{event_name="page_viewed",emitter="client",surface="cloud_web"} 1\n'));
  });

  it('mirrors external non-bot generation_finished and turn_finished events to Prometheus counters', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_TRACKING_INTERNAL_ACCOUNTS: 'acct_internal_only' }),
      { posthogFetch: capture.fetchFn },
    );

    const extActor = {
      accountId: 'acct_ext_prom_1',
      workspaceId: 'ws_ext_prom_1',
      workspaceType: 'personal' as const,
      surface: 'cloud_web' as const,
      studio: 'design' as const,
      workType: 'design' as const,
      deviceId: '55555555-5555-4555-8555-555555555555',
    };
    const internalActor = {
      ...extActor,
      accountId: 'acct_internal_only',
    };

    assert.equal(
      tracking.trackGenerationFinished(extActor, {
        generation_id: 'gen_prom_1',
        attempt_no: 1,
        modality: 'image',
        model_id: 'nano-banana-3',
        model_provider: 'google',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'failure',
        failure_stage: 'save',
        failure_code: 'storage_failed',
        failure_category: 'infra',
        duration_ms: 2100,
      }),
      true,
    );
    assert.equal(
      tracking.trackGenerationFinished(internalActor, {
        generation_id: 'gen_prom_internal',
        attempt_no: 1,
        modality: 'image',
        model_id: 'nano-banana-3',
        model_provider: 'google',
        billing_route: 'platform',
        caller: 'user',
        outcome: 'failure',
        failure_stage: 'save',
        failure_code: 'storage_failed',
        failure_category: 'infra',
        duration_ms: 2100,
      }),
      true,
    );
    assert.equal(
      tracking.trackTurnFinished(extActor, {
        turn_id: 'turn_prom_fast_reject',
        chat_id: 'chat_prom_1',
        work_id: 'work_prom_1',
        turn_index: 1,
        is_work_usable_before_turn: false,
        outcome: 'failure',
        failure_stage: 'runtime_start',
        failure_code: 'insufficient_balance',
        failure_category: 'policy',
        duration_ms: 1700,
        is_work_modified: false,
        is_usable_after_turn: false,
        tool_call_count: 0,
        tool_failure_count: 0,
        attachment_count: 0,
        model_id: 'deepseek-v4.1-flash',
      }),
      true,
    );
    assert.equal(
      tracking.trackTurnFinished(internalActor, {
        turn_id: 'turn_prom_internal_reject',
        chat_id: 'chat_prom_1',
        work_id: 'work_prom_1',
        turn_index: 1,
        is_work_usable_before_turn: false,
        outcome: 'failure',
        failure_stage: 'runtime_start',
        failure_code: 'insufficient_balance',
        failure_category: 'policy',
        duration_ms: 1700,
        is_work_modified: false,
        is_usable_after_turn: false,
        tool_call_count: 0,
        tool_failure_count: 0,
        attachment_count: 0,
        model_id: 'deepseek-v4.1-flash',
      }),
      true,
    );

    await tracking.shutdown({ timeoutMs: 2000 });

    const families = await metricsRegistry.getMetricsAsJSON();
    const findVal = (name: string, labels: Record<string, string>) =>
      families
        .find((f) => f.name === name)
        ?.values.find((v) =>
          Object.entries(labels).every(([k, val]) => v.labels[k] === val),
        )?.value;

    assert.equal(findVal('opengame_tracking_v2_events_total', { event_name: 'generation_finished' }), 1);
    assert.equal(findVal('opengame_tracking_v2_events_total', { event_name: 'turn_finished' }), 1);
    assert.equal(
      findVal('opengame_media_generation_finished_total', {
        surface: 'cloud_web',
        modality: 'image',
        outcome: 'failure',
        failure_stage: 'save',
        failure_code: 'storage_failed',
        failure_category: 'infra',
      }),
      1,
    );
    assert.equal(
      findVal('opengame_turn_balance_reject_total', {
        surface: 'cloud_web',
        studio: 'design',
        fast_reject: 'lt_5s',
      }),
      1,
    );
    assert.equal(
      findVal('opengame_turn_finished_total', {
        surface: 'cloud_web',
        studio: 'design',
        outcome: 'failure',
        failure_code: 'insufficient_balance',
      }),
      1,
    );
  });

  it('skips Prometheus mirroring for synthetic actors, lost rescans, and duplicate event_id, and mirrors cancelled outcomes', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_TRACKING_INTERNAL_ACCOUNTS: 'acct_internal_only' }),
      { posthogFetch: capture.fetchFn },
    );

    const extActor = {
      accountId: 'acct_ext_promise',
      workspaceId: 'ws_ext_promise',
      workspaceType: 'personal' as const,
      surface: 'cloud_web' as const,
      studio: 'design' as const,
      workType: 'design' as const,
      deviceId: '66666666-6666-4666-8666-666666666666',
    };
    const syntheticActor = { ...extActor, isSynthetic: true };

    const genProps = {
      generation_id: 'gen_prom_synthetic',
      attempt_no: 1,
      modality: 'image' as const,
      model_id: 'nano-banana-3',
      model_provider: 'google',
      billing_route: 'platform' as const,
      caller: 'user' as const,
      outcome: 'failure' as const,
      failure_stage: 'save' as const,
      failure_code: 'storage_failed' as const,
      failure_category: 'infra' as const,
      duration_ms: 500,
    };
    const turnProps = {
      turn_id: 'turn_prom_synthetic',
      chat_id: 'chat_prom_synthetic',
      work_id: 'work_prom_synthetic',
      turn_index: 1,
      is_work_usable_before_turn: false,
      outcome: 'failure' as const,
      failure_stage: 'runtime_start' as const,
      failure_code: 'insufficient_balance' as const,
      failure_category: 'policy' as const,
      duration_ms: 500,
      is_work_modified: false,
      is_usable_after_turn: false,
      tool_call_count: 0,
      tool_failure_count: 0,
      attachment_count: 0,
      model_id: 'deepseek-v4.1-flash',
    };

    // Synthetic traffic is still emitted to PostHog/Tracert, but never mirrored to Prometheus,
    // and the internal marker must not leak into the event payload.
    assert.equal(tracking.trackGenerationFinished(syntheticActor, genProps), true);
    assert.equal(tracking.trackTurnFinished(syntheticActor, turnProps), true);

    // Lost outcomes come from read-only reconciliation rescans and must never be mirrored.
    assert.equal(
      tracking.trackGenerationFinished(extActor, {
        ...genProps,
        generation_id: 'gen_prom_lost',
        outcome: 'lost',
        failure_stage: undefined,
        failure_code: undefined,
        failure_category: undefined,
      }),
      true,
    );
    assert.equal(
      tracking.trackGenerationFinished(extActor, {
        ...genProps,
        generation_id: 'gen_prom_lost',
        outcome: 'lost',
        failure_stage: undefined,
        failure_code: undefined,
        failure_category: undefined,
      }),
      false,
    );
    assert.equal(
      tracking.trackTurnFinished(extActor, {
        ...turnProps,
        turn_id: 'turn_prom_lost',
        outcome: 'lost',
        failure_stage: undefined,
        failure_code: undefined,
        failure_category: undefined,
      }),
      true,
    );

    // Cancelled outcomes are mirrored with bounded none failure labels.
    assert.equal(
      tracking.trackGenerationFinished(extActor, {
        ...genProps,
        generation_id: 'gen_prom_cancelled',
        modality: 'audio',
        outcome: 'cancelled',
        failure_stage: undefined,
        failure_code: undefined,
        failure_category: undefined,
      }),
      true,
    );
    assert.equal(
      tracking.trackTurnFinished(
        { ...extActor, studio: 'motion', workType: 'motion' },
        {
          ...turnProps,
          turn_id: 'turn_prom_cancelled',
          outcome: 'cancelled',
          failure_stage: undefined,
          failure_code: undefined,
          failure_category: undefined,
        },
      ),
      true,
    );

    // Duplicate deterministic event_id is deduplicated before mirroring.
    assert.equal(tracking.trackGenerationFinished(extActor, { ...genProps, generation_id: 'gen_prom_dup' }), true);
    assert.equal(tracking.trackGenerationFinished(extActor, { ...genProps, generation_id: 'gen_prom_dup' }), false);

    await tracking.shutdown({ timeoutMs: 2000 });

    const syntheticEvents = capture.events.filter((evt) =>
      evt.properties.generation_id === 'gen_prom_synthetic' || evt.properties.turn_id === 'turn_prom_synthetic',
    );
    assert.equal(syntheticEvents.length, 2);
    for (const evt of syntheticEvents) {
      assert.equal('isSynthetic' in evt.properties, false);
      assert.equal('is_synthetic' in evt.properties, false);
      const flat = Object.fromEntries(
        Object.entries(evt.properties).filter(([k]) => !k.startsWith('$')),
      );
      const check = validateV2Event(flat);
      assert.equal(check.ok, true, `unexpected validation error: ${check.errors.join('; ')}`);
    }

    const families = await metricsRegistry.getMetricsAsJSON();
    const findVal = (name: string, labels: Record<string, string>) =>
      families
        .find((f) => f.name === name)
        ?.values.find((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val))?.value;

    assert.equal(findVal('opengame_tracking_v2_events_total', { event_name: 'generation_finished' }), 2);
    assert.equal(findVal('opengame_tracking_v2_events_total', { event_name: 'turn_finished' }), 1);
    assert.equal(
      findVal('opengame_media_generation_finished_total', {
        surface: 'cloud_web',
        modality: 'image',
        outcome: 'failure',
        failure_stage: 'save',
        failure_code: 'storage_failed',
        failure_category: 'infra',
      }),
      1,
      'synthetic call skipped; duplicate real call mirrored exactly once',
    );
    assert.equal(
      findVal('opengame_turn_finished_total', {
        surface: 'cloud_web',
        studio: 'design',
        outcome: 'failure',
        failure_code: 'insufficient_balance',
      }),
      0,
      'synthetic turn_finished must not mirror to Prometheus',
    );
    assert.equal(
      findVal('opengame_media_generation_finished_total', { outcome: 'lost' }),
      undefined,
      'lost generation_finished must not mirror to Prometheus',
    );
    assert.equal(
      findVal('opengame_turn_finished_total', { outcome: 'lost' }),
      undefined,
      'lost turn_finished must not mirror to Prometheus',
    );
    assert.equal(
      findVal('opengame_media_generation_finished_total', {
        surface: 'cloud_web',
        modality: 'audio',
        outcome: 'cancelled',
        failure_stage: 'none',
        failure_code: 'none',
        failure_category: 'none',
      }),
      1,
    );
    assert.equal(
      findVal('opengame_turn_finished_total', {
        surface: 'cloud_web',
        studio: 'motion',
        outcome: 'cancelled',
        failure_code: 'none',
      }),
      1,
    );
  });
  it('honors non-PII V2ServerActorContext.isInternal on emitted events and skips Prometheus mirroring', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const tracking = createCloudTracking(
      '1.0.0',
      baseTestEnv({ APP_TRACKING_INTERNAL_EMAIL_DOMAINS: '@refly.ai,powerformer.net' }),
      { posthogFetch: capture.fetchFn },
    );

    // Helper reads the same matcher, including email-domain matches used at media submit time.
    assert.equal(tracking.isInternalActor({ email: 'staff@refly.ai' }), true);
    assert.equal(tracking.isInternalActor({ accountId: 'acct_staff_direct' }), false);
    assert.equal(tracking.isInternalActor({ email: 'person@example.test' }), false);

    const internalActor = {
      accountId: 'acct_worker_internal_marker',
      workspaceId: 'ws_worker_internal_marker',
      workspaceType: 'personal' as const,
      surface: 'cloud_web' as const,
      studio: 'design' as const,
      workType: 'design' as const,
      traceId: 'trace_worker_internal_marker',
      isInternal: true,
    };
    const genProps = {
      generation_id: 'gen_worker_internal_marker',
      attempt_no: 1,
      modality: 'image' as const,
      model_id: 'nano-banana-3',
      model_provider: 'google',
      billing_route: 'platform' as const,
      caller: 'user' as const,
      outcome: 'failure' as const,
      failure_stage: 'save' as const,
      failure_code: 'storage_failed' as const,
      failure_category: 'infra' as const,
      duration_ms: 500,
    };
    const turnProps = {
      turn_id: 'turn_worker_internal_marker',
      chat_id: 'chat_worker_internal_marker',
      work_id: 'work_worker_internal_marker',
      turn_index: 1,
      is_work_usable_before_turn: false,
      outcome: 'failure' as const,
      failure_stage: 'runtime_start' as const,
      failure_code: 'insufficient_balance' as const,
      failure_category: 'policy' as const,
      duration_ms: 500,
      is_work_modified: false,
      is_usable_after_turn: false,
      tool_call_count: 0,
      tool_failure_count: 0,
      attachment_count: 0,
      model_id: 'deepseek-v4.1-flash',
    };

    assert.equal(tracking.trackGenerationFinished(internalActor, genProps), true);
    assert.equal(tracking.trackTurnFinished(internalActor, turnProps), true);
    await tracking.flush();
    await tracking.shutdown({ timeoutMs: 2000 });

    const emitted = capture.events.filter(
      (evt) =>
        evt.properties.generation_id === genProps.generation_id ||
        evt.properties.turn_id === turnProps.turn_id,
    );
    assert.equal(emitted.length, 2);
    for (const evt of emitted) {
      assert.equal(evt.properties.is_internal, true);
      assert.equal('isInternal' in evt.properties, false);
    }

    const families = await metricsRegistry.getMetricsAsJSON();
    const findVal = (name: string, labels: Record<string, string>) =>
      families
        .find((f) => f.name === name)
        ?.values.find((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val))?.value;
    assert.equal(
      findVal('opengame_media_generation_finished_total', {
        surface: 'cloud_web',
        modality: 'image',
        outcome: 'failure',
        failure_stage: 'save',
        failure_code: 'storage_failed',
        failure_category: 'infra',
      }),
      0,
    );
    assert.equal(
      findVal('opengame_turn_finished_total', {
        surface: 'cloud_web',
        studio: 'design',
        outcome: 'failure',
        failure_code: 'insufficient_balance',
      }),
      0,
    );
  });

  it('delivers synthetic bridge exports without increasing the external export funnel', async t => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('1.0.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    t.after(() => tracking.shutdown());
    const actor: CloudTrackingBridgeActor = {
      accountId: 'acct_export', externalWorkspaceId: 'ws_export', workspaceType: 'personal',
    };
    const event = {
      exportId: 'synthetic_export', attemptNo: 1, workId: 'design_export', workType: 'design',
      studio: 'design', format: 'html_bundle', caller: 'user', outcome: 'success', durationMs: 42,
    } as const;
    const metric = 'opengame_tracking_v2_events_total{event_name="export_finished",emitter="server",surface="cloud_web"}';
    forwardCloudBridgeExportFinished(tracking, { ...actor, isSynthetic: true }, event);
    await tracking.flush();
    assert.equal(capture.events.length, 1);
    const props = capture.events[0]!.properties;
    assert.equal(props.export_id, event.exportId);
    assert.equal(props.is_internal, false);
    assert.equal('isSynthetic' in props || 'is_synthetic' in props, false);
    assert.ok((await metricsRegistry.metrics()).includes(`${metric} 0\n`));
    forwardCloudBridgeExportFinished(tracking, actor, { ...event, exportId: 'real_export' });
    await tracking.flush();
    assert.equal(capture.events.length, 2);
    assert.ok((await metricsRegistry.metrics()).includes(`${metric} 1\n`));
  });

  it('onGenerationFinished forwards actor.isSynthetic so synthetic bridge generations skip Prometheus mirroring', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
    });
    const { cloudTracking, cloudTrackingHooks } = createApiApp({
      config,
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const syntheticActor: CloudTrackingBridgeActor = {
      accountId: 'acct_bridge_synthetic',
      externalWorkspaceId: 'ws_bridge_synthetic',
      workspaceType: 'personal',
      email: 'external@example.test',
      isSynthetic: true,
    };
    const event: CloudBridgeGenerationFinishedEvent = {
      generationId: 'gen_bridge_synthetic',
      attemptNo: 1,
      modality: 'image',
      modelId: 'nano-banana-3',
      modelProvider: 'google',
      billingRoute: 'platform',
      caller: 'user',
      outcome: 'failure',
      failureStage: 'save',
      failureCode: 'storage_failed',
      failureCategory: 'infra',
      durationMs: 500,
      workType: 'design',
      studio: 'design',
    };

    await cloudTrackingHooks.onGenerationFinished?.(syntheticActor, event);
    await cloudTracking.flush();
    await cloudTracking.shutdown({ timeoutMs: 2000 });

    const emitted = capture.events.find(
      (evt) => evt.event === 'generation_finished' && evt.properties.generation_id === event.generationId,
    );
    assert.ok(emitted, 'synthetic generation_finished is still emitted to PostHog');
    assert.equal(emitted.properties.is_internal, false);
    assert.equal('isSynthetic' in emitted.properties, false);

    const families = await metricsRegistry.getMetricsAsJSON();
    const mirrored = families
      .find((f) => f.name === 'opengame_media_generation_finished_total')
      ?.values.find((v) => v.labels.surface === 'cloud_web' && v.labels.modality === 'image' && v.labels.outcome === 'failure');
    assert.equal(mirrored?.value ?? 0, 0, 'synthetic bridge generation must not mirror to Prometheus');
  });

  it('persists non-PII isInternal=true without email on media jobs submitted by internal email-domain users', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
    });
    let insertedRows: Record<string, unknown>[] = [];
    const enqueued: Array<{ name: string; payload: unknown }> = [];
    const fakeDb = {
      select() {
        return {
          from() {
            return {
              where() {
                return Promise.resolve([]);
              },
            };
          },
        };
      },
      insert() {
        return {
          values(row: Record<string, unknown>) {
            const created = {
              ...row,
              progress: 0,
              remoteId: null,
              remoteTerminal: false,
              savePending: false,
              failureStage: null,
              resultJson: null,
              errorCode: null,
              errorMessage: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              startedAt: null,
              terminalAt: null,
            };
            insertedRows.push(created);
            return { returning: async () => [created] };
          },
        };
      },
    } as unknown as Database;

    const { services, cloudTracking } = createApiApp({
      config,
      db: fakeDb,
      storage: {} as StoragePort,
      queues: {
        enqueueRender: async () => ({ jobId: 'render_job' }),
        enqueueMediaGenerate: async (...args: unknown[]) => {
          enqueued.push({ name: String(args[0]), payload: args[1] });
          return { jobId: 'media_job' };
        },
      } as unknown as ApiQueuesPort,
      eventBus: { publish: async () => {} } as unknown as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv({ APP_TRACKING_INTERNAL_EMAIL_DOMAINS: '@refly.ai,powerformer.net' }),
    });

    const internalAuth: AuthContext = {
      workspaceId: randomUUID(),
      userId: randomUUID(),
      appUserId: 'usr_internal_domain_1',
      externalWorkspaceId: null,
      workspaceType: 'personal',
      role: 'editor',
      scopes: ['media:generate'],
      authMode: 'oidc',
      authMethod: 'session_cookie',
      entry: 'web',
      email: 'staff@refly.ai',
    };
    await services.mediaJobs.submitGeneration(internalAuth, {
      modality: 'image',
      model: 'opendesign:mock-image-1',
      prompt: 'Internal domain submit',
      requestId: 'req_internal_domain_1',
    });
    assert.equal(enqueued.length, 1);
    const internalPayload = insertedRows[0]?.inputPayload as Record<string, unknown>;
    assert.equal(internalPayload.isInternal, true);
    assert.equal(internalPayload.isSynthetic, undefined);
    assert.equal('email' in internalPayload, false);
    assert.equal(JSON.stringify(internalPayload).includes('staff@refly.ai'), false);

    insertedRows = [];
    const externalAuth: AuthContext = {
      ...internalAuth,
      userId: randomUUID(),
      appUserId: 'usr_external_domain_1',
      email: 'person@example.test',
    };
    await services.mediaJobs.submitGeneration(externalAuth, {
      modality: 'image',
      model: 'opendesign:mock-image-1',
      prompt: 'External domain submit',
      requestId: 'req_external_domain_1',
    });
    assert.equal(enqueued.length, 2);
    const externalPayload = insertedRows[0]?.inputPayload as Record<string, unknown>;
    assert.equal(externalPayload.isInternal, undefined);
    assert.equal('email' in externalPayload, false);

    await cloudTracking.shutdown({ timeoutMs: 2000 });
  });

  it('OPEND-9271: emits structured media failure logs on opengame-api with low-sensitivity fields and never leaks diagnosticErrorSummary into PostHog', async () => {
    resetMetricsForTests();
    const capture = createPosthogCapture();
    const logRecords: Array<{ level: string; record: Record<string, unknown> }> = [];
    const logger = createLogger({
      level: 'debug',
      bindings: { service: 'api', role: 'api' },
      sink: (level, line) => {
        logRecords.push({ level, record: JSON.parse(line) as Record<string, unknown> });
      },
    });
    const config = parseConfig({
      NODE_ENV: 'test',
      WORKER_ROLE: 'api',
      APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
      AUTH_MODE: 'dev',
      SESSION_SECRET: '0'.repeat(32),
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost:5432/test',
      REDIS_URL: 'redis://localhost:6379',
    });
    const { cloudTracking, cloudTrackingHooks } = createApiApp({
      config,
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as ApiQueuesPort,
      eventBus: {} as ApiEventBusPort,
      authStore: new InMemoryAuthStore(),
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      logger,
      disableWelcomeBootstrap: true,
      trackingEnv: baseTestEnv(),
      trackingOptions: { posthogFetch: capture.fetchFn },
    });

    const actor: CloudTrackingBridgeActor = {
      accountId: 'acct_9271_log',
      externalWorkspaceId: 'ws_9271_log',
      workspaceType: 'personal',
      email: 'user@example.test',
    };

    // 1. unknown_error failure -> error level with full low-sensitivity context + redacted error_summary
    await cloudTrackingHooks.onGenerationFinished?.(actor, {
      generationId: 'pilot:job:gen_unknown_1',
      attemptNo: 1,
      modality: 'image',
      modelId: 'seedream-5.5',
      modelProvider: 'amr_media',
      capabilityId: 'text-to-image',
      billingRoute: 'platform',
      caller: 'own_agent',
      outcome: 'failure',
      failureStage: 'upstream',
      failureCode: 'unknown_error',
      failureCategory: 'product',
      upstreamErrorCode: 'mystery_code',
      durationMs: 412,
      workType: 'none',
      studio: 'super_agent',
      chatId: 'chat_9271_1',
      turnId: 'turn_9271_1',
      traceId: 'trace_9271_1',
      diagnosticErrorSummary:
        'Unexpected AMR error Cookie: a=1; od_auth=SECRET_COOKIE Authorization: Basic dXNlcjpwYXNz ' +
        'https://cdn.example.com/a.png?X-Amz-Signature=sig12345 alice@example.com ' +
        '{"prompt":"do not log user prompt truncated',
    });

    // 2. User / validation failure -> warn level
    await cloudTrackingHooks.onGenerationFinished?.(actor, {
      generationId: 'pilot:job:gen_user_1',
      attemptNo: 1,
      modality: 'audio',
      modelId: 'elevenlabs-sound-v3',
      modelProvider: 'amr_media',
      capabilityId: 'sound-effects',
      billingRoute: 'platform',
      caller: 'own_agent',
      outcome: 'failure',
      failureStage: 'validation',
      failureCode: 'invalid_input',
      failureCategory: 'product',
      durationMs: 25,
      workType: 'none',
      studio: 'super_agent',
      chatId: 'chat_9271_1',
      turnId: 'turn_9271_2',
      traceId: 'trace_9271_2',
      diagnosticErrorSummary: 'Pass sound effect description in top-level prompt',
    });

    // 3. Replaying the exact same failed (generationId, attemptNo) must NOT double-log,
    //    while a failure dropped by Tracking v2 (e.g. missing accountId) STILL logs with tracking_dropped: true.
    await cloudTrackingHooks.onGenerationFinished?.(actor, {
      generationId: 'pilot:job:gen_unknown_1',
      attemptNo: 1,
      modality: 'image',
      modelId: 'seedream-5.5',
      modelProvider: 'amr_media',
      billingRoute: 'platform',
      caller: 'own_agent',
      outcome: 'failure',
      failureStage: 'upstream',
      failureCode: 'unknown_error',
      failureCategory: 'product',
      durationMs: 412,
      workType: 'none',
      studio: 'super_agent',
    });
    await cloudTrackingHooks.onGenerationFinished?.(
      { ...actor, accountId: '' },
      {
        generationId: 'pilot:job:gen_dropped_1',
        attemptNo: 1,
        modality: 'image',
        modelId: 'seedream-5.5',
        modelProvider: 'amr_media',
        billingRoute: 'platform',
        caller: 'own_agent',
        outcome: 'failure',
        failureStage: 'validation',
        failureCode: 'invalid_input',
        failureCategory: 'product',
        durationMs: 18,
        workType: 'none',
        studio: 'super_agent',
        diagnosticErrorSummary: '{"parameters":{"text":"SECRET_SFX_TEXT"}}',
      },
    );

    // 4. Success & cancelled -> must NOT emit failure logs
    await cloudTrackingHooks.onGenerationFinished?.(actor, {
      generationId: 'pilot:job:gen_ok_1',
      attemptNo: 1,
      modality: 'image',
      modelId: 'seedream-5.5',
      modelProvider: 'amr_media',
      billingRoute: 'platform',
      caller: 'own_agent',
      outcome: 'success',
      durationMs: 1200,
      workType: 'none',
      studio: 'super_agent',
    });
    await cloudTrackingHooks.onGenerationFinished?.(actor, {
      generationId: 'pilot:job:gen_cancel_1',
      attemptNo: 1,
      modality: 'image',
      modelId: 'seedream-5.5',
      modelProvider: 'amr_media',
      billingRoute: 'platform',
      caller: 'own_agent',
      outcome: 'cancelled',
      durationMs: 180,
      workType: 'none',
      studio: 'super_agent',
    });

    await cloudTracking.flush();
    await cloudTracking.shutdown({ timeoutMs: 2000 });

    const failureLogs = logRecords.filter(entry => entry.record.msg === 'media_generation_finished_failure');
    assert.equal(failureLogs.length, 3, 'distinct outcome=failure events (including tracking-dropped) should log once each');

    const droppedLog = failureLogs.find(entry => entry.record.generation_id === 'pilot:job:gen_dropped_1');
    assert.ok(droppedLog);
    assert.equal(droppedLog.level, 'error');
    assert.equal(droppedLog.record.tracking_dropped, true);
    assert.doesNotMatch(String(droppedLog.record.error_summary), /SECRET_SFX_TEXT/);

    const unknownLog = failureLogs.find(entry => entry.record.generation_id === 'pilot:job:gen_unknown_1');
    assert.ok(unknownLog);
    assert.equal(unknownLog.level, 'error');
    assert.equal(unknownLog.record.outcome, 'failure');
    assert.equal(unknownLog.record.failure_category, 'product');
    assert.equal(unknownLog.record.failure_code, 'unknown_error');
    assert.equal(unknownLog.record.failure_stage, 'upstream');
    assert.equal(unknownLog.record.upstream_error_code, 'mystery_code');
    assert.equal(unknownLog.record.model_id, 'seedream-5.5');
    assert.equal(unknownLog.record.capability_id, 'text-to-image');
    assert.equal(unknownLog.record.modality, 'image');
    assert.equal(unknownLog.record.chat_id, 'chat_9271_1');
    assert.equal(unknownLog.record.turn_id, 'turn_9271_1');
    assert.equal(unknownLog.record.trace_id, 'trace_9271_1');
    assert.equal(unknownLog.record.duration_ms, 412);
    assert.equal(typeof unknownLog.record.error_summary, 'string');
    assert.doesNotMatch(
      String(unknownLog.record.error_summary),
      /SECRET_COOKIE|dXNlcjpwYXNz|sig12345|alice@example\.com|do not log user prompt/,
    );

    const validationLog = failureLogs.find(entry => entry.record.generation_id === 'pilot:job:gen_user_1');
    assert.ok(validationLog);
    assert.equal(validationLog.level, 'warn');
    assert.equal(validationLog.record.failure_code, 'invalid_input');
    assert.equal(validationLog.record.failure_stage, 'validation');

    // PostHog generation_finished events must NEVER carry diagnosticErrorSummary or error_summary.
    const posthogUnknown = capture.events.find(
      evt => evt.event === 'generation_finished' && evt.properties.generation_id === 'pilot:job:gen_unknown_1',
    );
    assert.ok(posthogUnknown);
    assert.equal('diagnosticErrorSummary' in posthogUnknown.properties, false);
    assert.equal('error_summary' in posthogUnknown.properties, false);
  });
});
