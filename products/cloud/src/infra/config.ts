import { SEO_SITE_DAILY_LIMIT, SEO_USER_DAILY_LIMIT } from '../services/html-community/seo-quota.ts';
import { gameTestConfig, type GameTestConfig } from './game-test-config.ts';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { htmlCommunityEnabled } from '../../shared/html-community-feature.ts';
import { prismPublicOrigin } from '../../shared/prism-publication.ts';
import { RuntimeEnv } from '../../shared/runtime-env.ts';
import { shelfAddress } from '../../gateway/cloud/shelf/client.ts';
import { assertCloudInternalSdks } from '../../gateway/cloud/internal-sdk.ts';
import { resolveNodeProductId } from '../../shared/product-identity.ts';
import {
  DEFAULT_TRACES_SAMPLE_RATE,
  parseSentryDsn,
} from '../../packages/observability/config.ts';
import {
  CREATOR_TRACERT_SPM_A,
  isClarityDisabledValue,
  parseClarityProjectId,
  parseTracertEndpoint,
  parseTracertSpmA,
} from '../../shared/tracking-runtime-config.ts';
import { parseProdHostList, resolveTrackingEnvironmentGate } from '../../tracking/v2/ingest-helpers.ts';
import { cloudTrackingLockReason } from '../cloud-tracking.ts';
import { normalizeTemplateFrameAncestors } from './game-play-csp.ts';
import { normalizeStrictHttpsCspOrigin, studioCspEnforced } from './studio-csp.ts';
import { mergedSiteEnvSchema, mergedSiteOrigins, validateMergedSiteConfig } from './merged-site.ts';
import { MAX_MEDIA_SAVE_PENDING_RETRIES } from '../contracts/jobs.ts';

const booleanEnv = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off', ''].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

const optionalNonEmptyString = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}, z.string().min(1).optional());

const optionalUrl = z.preprocess((value) => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().url().optional());

const templateFrameAncestors = z.string().trim().transform(raw =>
  normalizeTemplateFrameAncestors(raw ? raw.split(',') : []));

const renderCaptureWorkersEnv = z.preprocess((value) => {
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === '' || trimmed === 'auto') return 'auto';
    if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  }
  return value;
}, z.union([z.literal('auto'), z.number().int().min(1).max(8)]));

const pgStatementTimeoutEnv = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}, z.coerce.number().int().refine((value) => value === 0 || value >= 1000, {
  message: 'PG_STATEMENT_TIMEOUT_MS must be 0 or an integer >= 1000',
}).default(30_000));

/** Default hard limit of one Pilot turn in minutes (OPEND-6261). */
export const DEFAULT_PILOT_TURN_TIMEOUT_MINUTES = 60;

const NON_PROD_CLOUD_TRACKING_ENVS = new Set(['test', 'staging', 'development', 'preview']);

const rawConfigSchema = z.object({
  // Core service
  APP_PRODUCT: z.enum(['openmotion', 'opengame']),
  APP_DEPLOYMENT_MODE: z.enum(['local', 'hybrid', 'cloud']).default('local'),
  APP_PUBLIC_ORIGIN: z.string().url().default('http://127.0.0.1:4173'),
  PREVIEW_PUBLIC_ORIGIN: optionalUrl,
  GAME_MODEL_PREVIEW_ORIGIN: optionalUrl,
  GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS: templateFrameAncestors.optional(),
  WEB_PUBLISH_PUBLIC_ORIGIN: optionalUrl,
  APP_GAME_PREVIEW_ORIGIN: optionalUrl,
  STUDIO_ASSET_ARCHIVE_ENABLED: booleanEnv.default(false),
  // Optional comma/whitespace-separated extra HTTPS origins appended to Studio CSP `frame-src`.
  STUDIO_CSP_EXTRA_FRAME_ORIGINS: optionalNonEmptyString,
  STUDIO_CSP_ENFORCE: booleanEnv.optional(),
  STUDIO_HOSTED_POPUP_ORIGIN: optionalNonEmptyString,
  STUDIO_CSP_ENFORCE_ORIGIN: z.string().min(1).optional(),
  AMR_EMBEDDED_AUTH_ENABLED: booleanEnv.default(false),
  // Runtime kill switch for the post-sign-in AMR browser session sync (`/auth/amr-session/sync`).
  AMR_SESSION_SYNC_ENABLED: booleanEnv.default(true),
  AMR_EMBEDDED_AUTH_ORIGIN: optionalUrl,
  AMR_EMBEDDED_AUTH_CLIENT_ID: optionalNonEmptyString,
  AMR_EMBEDDED_AUTH_CLIENT_SECRET: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  PRISM_CONTENT_ENV: z.preprocess(value => value === '' ? undefined : value, z.enum(['dev', 'prod']).optional()),
  PRISM_PUBLIC_ORIGIN: optionalUrl,
  // Optional RSA SPKI PEM public key used to encrypt production `/prism-visual.json` (`VisualEnvelope`).
  PRISM_VISUAL_PUBLIC_KEY_PEM: optionalNonEmptyString,
  PRISM_VISUAL_KEY_ID: optionalNonEmptyString,
  GIT_SHA: optionalNonEmptyString,
  PRISM_CATALOG_READINESS_TIMEOUT_MS: z.preprocess(
    value => typeof value === 'string' && value.trim() === '' ? undefined : value,
    z.coerce.number().int().min(0).max(30_000).optional(),
  ),
  CATALOG_FILMSTRIP_AUTO_BAKE: booleanEnv.default(true),
  PREVIEW_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(900),
  PORT: z.coerce.number().int().min(1).max(65535).default(4173),
  BIND_HOST: z.string().min(1).default('0.0.0.0'),
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9090),
  METRICS_AUTH_TOKEN: optionalNonEmptyString,
  SYNTHETIC_PROBE_TOKEN: optionalNonEmptyString,
  // Shared application identity for feedback delivery and HTML moderation.
  FEISHU_APP_ID: optionalNonEmptyString,
  FEISHU_APP_SECRET: optionalNonEmptyString,
  FEISHU_HTML_REVIEW_CHAT_ID: optionalNonEmptyString,
  FEISHU_HTML_REVIEW_OPEN_IDS: optionalNonEmptyString,
  FEISHU_HTML_REVIEW_ENCRYPT_KEY: optionalNonEmptyString,
  FEISHU_HTML_REVIEW_VERIFICATION_TOKEN: optionalNonEmptyString,
  FEISHU_FEEDBACK_APP_TOKEN: optionalNonEmptyString,
  FEISHU_FEEDBACK_TABLE_ID: optionalNonEmptyString,
  NODE_ENV: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['development', 'test', 'production']).default('development'),
  ),
  WORKER_ROLE: z.enum(['api', 'media', 'render', 'channels']).default('api'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // Use at least 32 random bytes for the credential secret. All API replicas share it.
  CHANNEL_CREDENTIAL_ENCRYPTION_KEY: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  CHANNEL_CREDENTIAL_ENCRYPTION_KEYS: optionalNonEmptyString,
  CHANNEL_CREDENTIAL_ACTIVE_KEY_VERSION: z.preprocess(
    (value) => (value === undefined || value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
  WECHAT_CREDENTIAL_ENCRYPTION_KEY: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  // At least 32 random bytes; seals the Pilot grants of running cloud turns in PostgreSQL. All API replicas share it.
  PILOT_GRANT_ENCRYPTION_KEY: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  WECHAT_EGRESS_IP: optionalNonEmptyString.pipe(z.union([z.ipv4(), z.ipv6()]).optional()),

  // Postgres
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  PG_STATEMENT_TIMEOUT_MS: pgStatementTimeoutEnv,

  // Redis
  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  REDIS_CACHE_URL: optionalNonEmptyString,
  REDIS_CACHE_TTL_SEC: z.coerce.number().int().min(10).max(86_400).default(3600),

  // Object Storage (S3 / R2 / MinIO / RustFS)
  S3_ENDPOINT: optionalUrl,
  S3_PUBLIC_ENDPOINT: optionalUrl,
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1).default('openmotion'),
  S3_ACCESS_KEY_ID: optionalNonEmptyString,
  S3_SECRET_ACCESS_KEY: optionalNonEmptyString,
  S3_FORCE_PATH_STYLE: booleanEnv.default(true),
  S3_PRESIGN_PUT_TTL_SEC: z.coerce.number().int().min(30).max(86_400).default(900),
  S3_PRESIGN_GET_TTL_SEC: z.coerce.number().int().min(30).max(86_400).default(300),
  S3_PRESIGN_CACHE_WINDOW_SEC: z.coerce.number().int().positive().default(3600),

  // Auth & sessions
  TEXT_PATCH_WRITES: booleanEnv.default(false),
  AUTH_MODE: z.enum(['oidc', 'dev']).default('oidc'),
  ALLOW_INSECURE_DEV_AUTH: booleanEnv.default(false),
  DEV_WORKSPACE_ID: z.string().uuid().default('00000000-0000-4000-8000-000000000001'),
  DEV_USER_ID: z.string().uuid().default('00000000-0000-4000-8000-000000000002'),
  DEV_PAT: z.string().min(16).default('om_pat_devlocal_000000000000000000000000'),
  SESSION_SECRET: optionalNonEmptyString,
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),

  // OIDC
  OIDC_ISSUER: optionalUrl,
  OIDC_CLIENT_ID: optionalNonEmptyString,
  OIDC_CLIENT_SECRET: optionalNonEmptyString,
  OIDC_CALLBACK_URL: optionalUrl,
  OIDC_SCOPES: z.string().min(1).default('openid profile email'),
  OIDC_CLAIM_SUB: z.string().min(1).default('sub'),
  OIDC_CLAIM_EMAIL: z.string().min(1).default('email'),
  OIDC_CLAIM_NAME: z.string().min(1).default('name'),
  OIDC_CLAIM_WORKSPACE: optionalNonEmptyString,

  // Remote MCP OAuth 2.1
  MCP_OAUTH_MODE: z.enum(['proxy', 'delegated']).default('proxy'),
  MCP_OAUTH_ISSUER: optionalUrl,
  MCP_MAX_BODY_BYTES: z.coerce.number().int().min(1024 * 1024).max(64 * 1024 * 1024).default(10_485_760),
  OAUTH_DCR_ALLOWED_HTTPS_HOSTS: optionalNonEmptyString,
  OAUTH_DCR_BLOCKED_HTTPS_HOSTS: optionalNonEmptyString,
  OAUTH_DCR_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(30),

  // Unified OpenDesign Model Gateway & AMR Identity
  MODEL_GATEWAY_MODE: z.enum(['opendesign', 'mock']).default('opendesign'),
  PILOT_URLS: optionalNonEmptyString,
  AMR_API_INTERNAL_URL: optionalUrl,
  AMR_IDENTITY_INTERNAL_URL: z.string().trim().optional().transform(value => value || undefined).refine((value) => {
    if (!value) return true;
    // Match the raw origin before URL normalization can hide escapes or path segments.
    const match = /^https?:\/\/([a-z0-9-]{1,63})\.([a-z0-9-]{1,63})\.svc(?:\.cluster\.local)?(?::([0-9]{1,5}))?\/?$/.exec(value);
    if (!match) return false;
    const [, service, namespace, port] = match;
    return /^[a-z]/.test(service) && !service.endsWith('-') && !namespace.startsWith('-') && !namespace.endsWith('-') &&
      (!port || (Number(port) > 0 && Number(port) <= 65535));
  }, 'Expected an HTTP(S) Kubernetes Service origin with an optional port.'),
  OPENGAME_INTERNAL_API_TOKEN: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  // Contract 1: Internal session resolution token shared across opengame-api, opendesign-api, and opentv-api.
  OPENGAME_SESSION_RESOLVE_TOKEN: optionalNonEmptyString.pipe(z.string().min(16).optional()),
  // Contract 2: Internal SuperAgent Design HTTP API base URL and dedicated token (opengame-api -> opendesign-api).
  OPENDESIGN_INTERNAL_BASE_URL: optionalUrl,
  OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: optionalNonEmptyString.pipe(z.string().min(16).optional()),
  // Optional cutover latch to block legacy `/motion-api/design/*` writes once `/api/design/*` traffic has cut over.
  OPENDESIGN_DISABLE_LEGACY_MOTION_DESIGN_WRITES: booleanEnv.default(false),
  // Contract 2 (TV): SuperAgent internal HTTP bridge to independent `services/opentv-api` (`/api/internal/opentv/*`).
  OPENTV_INTERNAL_BASE_URL: optionalUrl,
  OPENTV_SUPERAGENT_SERVICE_TOKEN: optionalNonEmptyString.pipe(z.string().min(16).optional()),
  // Feature flag enabling the Phase-1 standalone `workflow-apps-api` iframe host shell on `/apps/:slug`.
  // Keep `false` on production `/apps/drama-ad` traffic until the follow-up #1965 parity PR lands
  // (template timeline, product photo staging, paid/split retries, clip recovery, and Python finishing).
  WORKFLOW_APPS_STANDALONE_ENABLED: booleanEnv.default(false),
  // Pilot's confidential OAuth client: it refreshes each turn's OpenGame MCP tokens at `POST /oauth/token` (OPEND-6188).
  PILOT_OAUTH_CLIENT_ID: optionalNonEmptyString.pipe(z.string().max(128).optional()),
  PILOT_OAUTH_CLIENT_SECRET: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  // Hard limit of one Pilot turn in minutes; the turn is stopped (keeping saved files) when it elapses (OPEND-6261).
  PILOT_TURN_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(DEFAULT_PILOT_TURN_TIMEOUT_MINUTES),
  // Workspace library storage quota (OPEND-8106). Hard blocking is opt-in; the default is observe-only (usage API,
  // warning levels) so public quota commitments and enforcement can be switched on per environment.
  // Enable only after the historical backfill finishes and a full audit reports no differences.
  LIBRARY_QUOTA_HARD_BLOCK_ENABLED: booleanEnv.default(false),
  // JSON object of plan name -> GiB, merged over the defaults (Free=1, Plus=5, Pro=20, Max=100, Enterprise=500).
  LIBRARY_QUOTA_TIERS_GIB_JSON: optionalNonEmptyString,
  LIBRARY_QUOTA_WORKSPACE_OVERRIDES_GIB_JSON: optionalNonEmptyString,
  LIBRARY_QUOTA_WARNING_RATIO: z.coerce.number().min(0).max(1).default(0.8),
  LIBRARY_QUOTA_CRITICAL_RATIO: z.coerce.number().min(0).max(1).default(0.95),
  // What to do when the plan cannot be resolved because billing is unavailable.
  LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY: z.enum(['fail_open', 'fail_closed']).default('fail_open'),
  LIBRARY_QUOTA_RESERVATION_TTL_SEC: z.coerce.number().int().min(60).max(86_400).default(1_800),
  // Capacity assumed to be needed by one generation before its real size is known.
  LIBRARY_QUOTA_GENERATION_ESTIMATE_IMAGE_MIB: z.coerce.number().min(0).default(10),
  LIBRARY_QUOTA_GENERATION_ESTIMATE_VIDEO_MIB: z.coerce.number().min(0).default(200),
  LIBRARY_QUOTA_GENERATION_ESTIMATE_AUDIO_MIB: z.coerce.number().min(0).default(20),
  OPENDESIGN_API_URL: z.string().url().default('https://amr-api.open-design.ai'),
  OPENDESIGN_LINK_URL: z.string().url().default('https://amr-link.open-design.ai'),
  // OpenDesign web console that account/plan links open; non-production environments point at their own console.
  OPENDESIGN_CONSOLE_URL: z.string().url().default('https://open-design.ai/cloud'),
  OPENDESIGN_PRICING_URL: optionalUrl,
  OPENDESIGN_BILLING_RETURN_ENABLED: booleanEnv.default(false),
  OPENDESIGN_ONE_TAP_INTERNAL_URL: optionalUrl,
  OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: optionalNonEmptyString,
  OPENDESIGN_INTERNAL_API_TOKEN: optionalNonEmptyString,
  OPENDESIGN_S2S_API_KEY: optionalNonEmptyString,
  AMR_IDENTITY_CACHE_TTL_SEC: z.coerce.number().int().min(1).max(60).default(60),
  OPENDESIGN_ASR_URL: optionalUrl,
  OPENDESIGN_BILLING_SYNC_ENABLED: booleanEnv.default(true),
  // Working directory of workspace conversations and games. With Shelf it is a pod-local cache and may be left unset
  // (a directory under the system temporary directory is used); without Shelf it holds the games and enables the routes.
  APP_DATA_DIR: optionalNonEmptyString,
  PAT_AUTH_ENABLED: booleanEnv.default(false),
  APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: booleanEnv.default(false),
  // Hand Game routes to the shell.
  APP_GAME_SHELL_ENABLED: booleanEnv.default(false),
  APP_STUDIO_SHELL_DECLARATION: booleanEnv.default(false).describe('Declare eligible Studio documents to the gateway'),
  // OpenGame defaults to the Game shell setting unless the Motion mount is configured separately.
  APP_MOTION_LANE_ENABLED: booleanEnv.optional(),
  APP_GAME_ARCHIVE_IMPORT_ENABLED: booleanEnv.default(false),
  // Serving under another host's path prefix; every switch stays off while APP_MERGED_SITE_ORIGIN is unset.
  ...mergedSiteEnvSchema,
  APP_MERGED_SITE_PASSTHROUGH: booleanEnv.default(false),
  ALLOW_DOH_FAKEIP_FALLBACK: booleanEnv.default(false),

  // Worker tuning, history coalescing & GC
  MEDIA_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(20),
  MEDIA_INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(100).optional(),
  MEDIA_GENERATE_CONCURRENCY: z.coerce.number().int().min(1).max(200).optional(),
  MEDIA_SAVE_PENDING_RETRY_DELAYS_MS: z.preprocess((value) => {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return undefined;
      return trimmed.split(',').map((part) => Number.parseInt(part.trim(), 10));
    }
    return value;
  }, z.array(z.number().int().min(0).max(3_600_000)).min(0).max(MAX_MEDIA_SAVE_PENDING_RETRIES).default([2_000, 10_000, 30_000])),
  APP_MEDIA_QUEUED_CAP_PER_WORKSPACE: z.coerce.number().int().min(1).max(1000).default(100),
  APP_MEDIA_RUNNING_CAP_PER_WORKSPACE: z.coerce.number().int().min(1).max(100).default(12),
  APP_MEDIA_BUSY_QUEUE_WINDOW_MS: z.coerce.number().int().min(1000).max(24 * 60 * 60_000).default(75 * 60_000),
  KUBERNETES_SERVICE_HOST: z.string().optional(),
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  TRAILER_RECORDING_MODE: z.enum(['legacy', 'drain', 'scoped']).optional(),
  TRAILER_BROKER_ORIGIN: optionalNonEmptyString,
  RENDER_CAPTURE_WORKERS: renderCaptureWorkersEnv.default('auto'),
  BLOB_GC_GRACE_SECONDS: z.coerce.number().int().min(0).default(604_800),
  HISTORY_COALESCE_WINDOW_MS: z.coerce.number().int().min(0).default(4000),

  // Cloud web observability (Sentry DSN injected into Studio HTML at runtime; empty = disabled)
  SENTRY_WEB_DSN: optionalUrl,
  SENTRY_ENVIRONMENT: optionalNonEmptyString,
  SENTRY_RELEASE: optionalNonEmptyString,
  SENTRY_TRACES_SAMPLE_RATE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().min(0).max(1).default(DEFAULT_TRACES_SAMPLE_RATE),
  ),
  SENTRY_ERROR_SAMPLE_RATE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().min(0).max(1).optional(),
  ),

  // Backend OTLP/HTTP trace export -> Tempo (e.g. http://otel-collector-opentelemetry-collector.refly-observability.svc:4318/v1/traces; empty = disabled)
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: optionalUrl,
  OTEL_TRACES_SAMPLE_RATE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().min(0).max(1).default(1),
  ),

  // Cloud web analytics (Tracert spmA injected into Studio HTML at runtime; empty = disabled)
  APP_TRACERT_SPM_A: optionalNonEmptyString,
  APP_TRACERT_ENDPOINT: optionalNonEmptyString,
  PUBLIC_CLARITY_PROJECT_ID: optionalNonEmptyString,

  // OpenDesign Tracking v2 governance & environment leak gates
  APP_TRACKING_ENV: optionalNonEmptyString,
  APP_TRACKING_PROD_HOSTS: optionalNonEmptyString,
  APP_TRACKING_TEST_RUN_ID: optionalNonEmptyString,
  APP_TRACKING_COLD_ARCHIVE_ENABLED: booleanEnv.default(false),
  APP_TRACKING_INTERNAL_ACCOUNTS: optionalNonEmptyString,
  APP_TRACKING_INTERNAL_DEVICES: optionalNonEmptyString,
  APP_TRACKING_INTERNAL_EMAIL_DOMAINS: optionalNonEmptyString,
  APP_TRACKING_PILOT_FIRST_FULL_DAY: optionalNonEmptyString.pipe(z.iso.date().optional()),
  APP_TRACKING_PILOT_REPORT_TOKEN: optionalNonEmptyString.pipe(z.string().min(32).optional()),
  APP_COMMIT: optionalNonEmptyString,
  APP_TRACKING_PROD_API_KEY: optionalNonEmptyString,
  APP_TRACKING_NONPROD_API_KEY: optionalNonEmptyString,

  // Public game runtime analytics relay (same-origin /t/events proxy on share host; empty = disabled)
  GAME_RUNTIME_TRACERT_SPM_A: optionalNonEmptyString,
  GAME_RUNTIME_TRACERT_ENDPOINT: optionalNonEmptyString,
  GAME_RUNTIME_TRACERT_ENVIRONMENT: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['prod', 'test']).optional(),
  ),

  // OpenDesign Explore (HTML Community) cloud controls & quotas
  HTML_COMMUNITY_ENABLED: z.preprocess(htmlCommunityEnabled, z.boolean()),
  HTML_COMMUNITY_REVIEW_PREVIEW_SECRET: optionalNonEmptyString,
  HTML_COMMUNITY_REVIEWER_ACCOUNTS: optionalNonEmptyString,
  OPENDESIGN_HTML_MODERATION_TOKEN: optionalNonEmptyString,
  OPENDESIGN_HTML_COMMUNITY_ADMIN_TOKEN: optionalNonEmptyString,
  HTML_COMMUNITY_AUTO_APPROVE: booleanEnv.default(false),
  HTML_COMMUNITY_FREE_MAX_BYTES: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  HTML_COMMUNITY_PAID_MAX_BYTES: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  HTML_COMMUNITY_FREE_DAILY_DEPLOYS: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  HTML_COMMUNITY_FREE_MAX_PUBLIC_LINKS: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  HTML_COMMUNITY_AUTO_APPROVE_MIN_SCORE: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ),
  HTML_COMMUNITY_SEO_LLM_ENABLED: booleanEnv.default(false),
  HTML_COMMUNITY_SEO_LLM_USER_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(SEO_USER_DAILY_LIMIT),
  HTML_COMMUNITY_SEO_LLM_SITE_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(SEO_SITE_DAILY_LIMIT),
  HTML_COMMUNITY_SEO_LLM_BASE_URL: optionalUrl,
  HTML_COMMUNITY_SEO_LLM_API_KEY: optionalNonEmptyString,
  HTML_COMMUNITY_SEO_LLM_PROVIDER_ID: optionalNonEmptyString,
  HTML_COMMUNITY_SEO_LLM_FORMAT: z.enum(['json_schema', 'json_object', 'off']).default('json_schema'),
  HTML_COMMUNITY_SEO_LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(25_000),
  HTML_COMMUNITY_SEO_LLM_MODEL: optionalNonEmptyString,
});

export function maintenanceDatabaseUrl(env = new RuntimeEnv().source): string {
  return rawConfigSchema.shape.DATABASE_URL.parse(env.DATABASE_URL);
}

// The pre-rollout job needs no database, auth or application secrets.
const studioAssetArchiveSchema = rawConfigSchema.pick({
  STUDIO_ASSET_ARCHIVE_ENABLED: true,
  S3_BUCKET: true, S3_REGION: true, S3_ENDPOINT: true, S3_FORCE_PATH_STYLE: true,
  S3_ACCESS_KEY_ID: true, S3_SECRET_ACCESS_KEY: true,
});

export function studioAssetArchiveConfig(env = new RuntimeEnv().source) {
  return studioAssetArchiveSchema.parse(env);
}

export type AppConfig = z.infer<typeof rawConfigSchema> & {
  readonly gameTestVerifier?: GameTestConfig;
  readonly objectStorageConfigured?: boolean;
  /** Shelf, where cloud games and their media are kept, is configured; it enables the cloud game routes. */
  readonly gameShelfConfigured?: boolean;
  /** Fail-closed production cloud latch resolved from deployment, tracking environment, and NODE_ENV. */
  readonly isProductionCloud?: boolean;
};

/**
 * Settings that the cloud shares with the rest of the product are read through the runtime
 * environment class; every other setting is read as is.
 */
function cloudInput(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const runtime = new RuntimeEnv(env);
  const product = resolveNodeProductId({ env });
  const gameEnv = runtime.raw('prismEnv')?.trim();
  const inheritedEnv = product === 'opengame' && !env.PRISM_CONTENT_ENV && (gameEnv === 'dev' || gameEnv === 'prod')
    ? gameEnv : undefined;
  return {
    ...env,
    APP_PRODUCT: product,
    APP_DEPLOYMENT_MODE: runtime.raw('deploymentMode')?.trim().toLowerCase() || undefined,
    PRISM_CONTENT_ENV: env.PRISM_CONTENT_ENV || inheritedEnv,
    PRISM_PUBLIC_ORIGIN: env.PRISM_PUBLIC_ORIGIN?.trim() || (inheritedEnv && prismPublicOrigin(inheritedEnv)),
    APP_PUBLIC_ORIGIN: runtime.raw('publicOrigin'),
    PREVIEW_PUBLIC_ORIGIN: env.PREVIEW_PUBLIC_ORIGIN || env.APP_GAME_PREVIEW_ORIGIN,
    PORT: runtime.raw('port'),
    APP_DATA_DIR: runtime.get('dataDir'),
    APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: runtime.raw('pilotAllowEvalSkillOverride'),
    APP_GAME_ARCHIVE_IMPORT_ENABLED: runtime.raw('gameArchiveImportEnabled'),
    APP_TRACERT_SPM_A: runtime.get('tracertSpmA'),
    APP_TRACERT_ENDPOINT: runtime.get('tracertEndpoint'),
    OPENGAME_SESSION_RESOLVE_TOKEN: env.OPENGAME_SESSION_RESOLVE_TOKEN || runtime.get('sessionResolveToken'),
  };
}

export function parseConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = rawConfigSchema.safeParse(cloudInput(env));
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`INVALID_CONFIG: ${details}`);
  }

  const config = parsed.data;
  const channelKeyring = parseChannelCredentialKeyring(config.CHANNEL_CREDENTIAL_ENCRYPTION_KEYS, config.CHANNEL_CREDENTIAL_ENCRYPTION_KEY);
  if (config.WORKER_ROLE === 'channels' && channelKeyring.size === 0) {
    throw new Error('INVALID_CONFIG: WORKER_ROLE=channels requires CHANNEL_CREDENTIAL_ENCRYPTION_KEY or CHANNEL_CREDENTIAL_ENCRYPTION_KEYS.');
  }
  if (config.APP_TRACKING_PILOT_REPORT_TOKEN &&
    [config.OPENGAME_INTERNAL_API_TOKEN, config.OPENDESIGN_INTERNAL_API_TOKEN].includes(config.APP_TRACKING_PILOT_REPORT_TOKEN)) {
    throw new Error('INVALID_CONFIG: APP_TRACKING_PILOT_REPORT_TOKEN must be a dedicated credential.');
  }
  if (config.OPENGAME_INTERNAL_API_TOKEN) {
    config.AMR_API_INTERNAL_URL ??= config.OPENDESIGN_API_URL;
    const url = new URL(config.AMR_API_INTERNAL_URL);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('AMR_API_INTERNAL_URL must be an HTTP(S) URL without credentials.');
    }
  }

  if (Boolean(config.OPENDESIGN_INTERNAL_BASE_URL) !== Boolean(config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN)) {
    throw new Error('INVALID_CONFIG: OPENDESIGN_INTERNAL_BASE_URL and OPENDESIGN_SUPERAGENT_SERVICE_TOKEN must be set together.');
  }
  if (
    config.OPENGAME_SESSION_RESOLVE_TOKEN &&
    config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN &&
    config.OPENGAME_SESSION_RESOLVE_TOKEN === config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN
  ) {
    throw new Error('INVALID_CONFIG: OPENGAME_SESSION_RESOLVE_TOKEN and OPENDESIGN_SUPERAGENT_SERVICE_TOKEN must be independent credentials.');
  }
  if (
    config.OPENGAME_SESSION_RESOLVE_TOKEN &&
    [config.OPENGAME_INTERNAL_API_TOKEN, config.OPENDESIGN_INTERNAL_API_TOKEN].includes(config.OPENGAME_SESSION_RESOLVE_TOKEN)
  ) {
    throw new Error('INVALID_CONFIG: OPENGAME_SESSION_RESOLVE_TOKEN must be a dedicated credential.');
  }
  if (
    config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN &&
    [config.OPENGAME_INTERNAL_API_TOKEN, config.OPENDESIGN_INTERNAL_API_TOKEN].includes(config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN)
  ) {
    throw new Error('INVALID_CONFIG: OPENDESIGN_SUPERAGENT_SERVICE_TOKEN must be a dedicated credential.');
  }

  if (Boolean(config.OPENTV_INTERNAL_BASE_URL) !== Boolean(config.OPENTV_SUPERAGENT_SERVICE_TOKEN)) {
    throw new Error('INVALID_CONFIG: OPENTV_INTERNAL_BASE_URL and OPENTV_SUPERAGENT_SERVICE_TOKEN must be set together.');
  }
  if (
    config.OPENGAME_SESSION_RESOLVE_TOKEN &&
    config.OPENTV_SUPERAGENT_SERVICE_TOKEN &&
    config.OPENGAME_SESSION_RESOLVE_TOKEN === config.OPENTV_SUPERAGENT_SERVICE_TOKEN
  ) {
    throw new Error('INVALID_CONFIG: OPENGAME_SESSION_RESOLVE_TOKEN and OPENTV_SUPERAGENT_SERVICE_TOKEN must be independent credentials.');
  }
  if (
    config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN &&
    config.OPENTV_SUPERAGENT_SERVICE_TOKEN &&
    config.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN === config.OPENTV_SUPERAGENT_SERVICE_TOKEN
  ) {
    throw new Error('INVALID_CONFIG: OPENDESIGN_SUPERAGENT_SERVICE_TOKEN and OPENTV_SUPERAGENT_SERVICE_TOKEN must be independent credentials.');
  }
  if (
    config.OPENTV_SUPERAGENT_SERVICE_TOKEN &&
    [config.OPENGAME_INTERNAL_API_TOKEN, config.OPENDESIGN_INTERNAL_API_TOKEN].includes(config.OPENTV_SUPERAGENT_SERVICE_TOKEN)
  ) {
    throw new Error('INVALID_CONFIG: OPENTV_SUPERAGENT_SERVICE_TOKEN must be a dedicated credential.');
  }

  if (Boolean(config.PILOT_OAUTH_CLIENT_ID) !== Boolean(config.PILOT_OAUTH_CLIENT_SECRET)) {
    throw new Error('INVALID_CONFIG: PILOT_OAUTH_CLIENT_ID and PILOT_OAUTH_CLIENT_SECRET must be set together.');
  }

  // Fail-closed production cloud startup latch: forbid dev/eval/mock overrides and unencrypted/unauthenticated Pilot grants.
  // In cloud mode, default to fail-closed production enforcement unless explicitly opted into a non-production
  // environment via APP_TRACKING_ENV (test/staging/development/preview) or an explicit non-prod NODE_ENV (development/test).
  const normalizedTrackingEnv = (config.APP_TRACKING_ENV ?? '').trim().toLowerCase();
  const rawNodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  const isExplicitNonProdNodeEnv = rawNodeEnv === 'development' || rawNodeEnv === 'test';
  // Test deployments exercise the enforcing policy before production opts in.
  config.STUDIO_CSP_ENFORCE ??= !config.STUDIO_CSP_ENFORCE_ORIGIN &&
    config.APP_DEPLOYMENT_MODE === 'cloud' && normalizedTrackingEnv === 'test' && config.NODE_ENV !== 'test';
  if (config.STUDIO_CSP_ENFORCE && !hasIsolatedStudioContentOrigins(config)) {
    throw new Error('INVALID_CONFIG: STUDIO_CSP_ENFORCE requires HTTPS app, preview and publication origins on separate app/content hostnames.');
  }
  if (config.AMR_EMBEDDED_AUTH_ENABLED && (
    !config.STUDIO_CSP_ENFORCE || !hasIsolatedStudioContentOrigins(config) ||
    !normalizeStrictHttpsCspOrigin(config.AMR_EMBEDDED_AUTH_ORIGIN) ||
    !config.AMR_EMBEDDED_AUTH_CLIENT_ID || !config.AMR_EMBEDDED_AUTH_CLIENT_SECRET ||
    config.AUTH_MODE !== 'oidc' || !config.OPENGAME_INTERNAL_API_TOKEN ||
    !(config.OPENDESIGN_INTERNAL_API_TOKEN || config.OPENDESIGN_S2S_API_KEY) || config.TRUST_PROXY_HOPS <= 0
  )) throw new Error('INVALID_CONFIG: AMR_EMBEDDED_AUTH_ENABLED requires approved HTTPS isolation, enforcing CSP, enrolled AMR and Pilot service credentials, and trusted ingress.');
  const isProductionCloud =
    config.APP_DEPLOYMENT_MODE === 'cloud' &&
    (
      normalizedTrackingEnv === 'production' ||
      normalizedTrackingEnv === 'prod' ||
      (!NON_PROD_CLOUD_TRACKING_ENVS.has(normalizedTrackingEnv) && !isExplicitNonProdNodeEnv)
    );
  const gameTestVerifier = gameTestConfig(env, config, isProductionCloud);
  // Split-prefix mode can discard a multi-origin setting during validation.
  if (config.STUDIO_CSP_ENFORCE_ORIGIN && config.APP_MERGED_SITE_ORIGIN && !config.APP_MERGED_SITE_PASSTHROUGH) {
    throw new Error('INVALID_CONFIG: STUDIO_CSP_ENFORCE_ORIGIN requires passthrough for merged sites.');
  }
  config.APP_MERGED_SITE_ORIGIN = validateMergedSiteConfig(config, isProductionCloud);
  if (config.STUDIO_CSP_ENFORCE_ORIGIN) {
    const origin = config.STUDIO_CSP_ENFORCE_ORIGIN;
    if (config.STUDIO_CSP_ENFORCE) {
      throw new Error('INVALID_CONFIG: STUDIO_CSP_ENFORCE_ORIGIN cannot be combined with STUDIO_CSP_ENFORCE=true.');
    }
    if (normalizeStrictHttpsCspOrigin(origin) !== origin ||
        (origin !== normalizeStrictHttpsCspOrigin(config.APP_PUBLIC_ORIGIN) &&
          !mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN).includes(origin))) {
      throw new Error('INVALID_CONFIG: STUDIO_CSP_ENFORCE_ORIGIN must be one exact HTTPS application or merged-site origin.');
    }
    if (!hasIsolatedStudioContentOrigins(config) ||
        !hasIsolatedStudioContentOrigins({ ...config, APP_PUBLIC_ORIGIN: origin })) {
      throw new Error('INVALID_CONFIG: STUDIO_CSP_ENFORCE_ORIGIN requires isolated HTTPS app and content hostnames.');
    }
  }
  if (config.STUDIO_HOSTED_POPUP_ORIGIN) {
    const site = config.STUDIO_HOSTED_POPUP_ORIGIN;
    const sites = mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN);
    if (!config.APP_MERGED_SITE_PASSTHROUGH || !sites.includes(site) || normalizeStrictHttpsCspOrigin(site) !== site ||
        new URL(site).hostname === new URL(config.APP_PUBLIC_ORIGIN).hostname) {
      throw new Error('INVALID_CONFIG: STUDIO_HOSTED_POPUP_ORIGIN requires one registered HTTPS passthrough site distinct from the legacy host.');
    }
    if (!studioCspEnforced(config, site) || !hasIsolatedStudioContentOrigins({ ...config, APP_PUBLIC_ORIGIN: site })) {
      throw new Error('INVALID_CONFIG: STUDIO_HOSTED_POPUP_ORIGIN requires enforced CSP on that exact origin and isolated content hosts.');
    }
    if (config.AMR_EMBEDDED_AUTH_ENABLED || config.AUTH_MODE !== 'oidc' || !config.OIDC_ISSUER) {
      throw new Error('INVALID_CONFIG: STUDIO_HOSTED_POPUP_ORIGIN requires OIDC and AMR_EMBEDDED_AUTH_ENABLED=false.');
    }
    // Never enable credential entry from the general API default. Keep hosted navigation
    // available when the explicit endpoint is missing or outside the trusted issuer origin.
    const api = normalizeStrictHttpsCspOrigin(env.OPENDESIGN_API_URL);
    if (!api || api !== config.OPENDESIGN_API_URL || api !== new URL(config.OIDC_ISSUER).origin ||
        sites.includes(api) || api === new URL(config.APP_PUBLIC_ORIGIN).origin ||
        !hasIsolatedStudioContentOrigins({ ...config, APP_PUBLIC_ORIGIN: api })) {
      config.STUDIO_HOSTED_POPUP_ORIGIN = undefined;
    }
  }
  if (isProductionCloud) {
    if (config.ALLOW_INSECURE_DEV_AUTH === true) {
      throw new Error('INVALID_CONFIG: ALLOW_INSECURE_DEV_AUTH cannot be enabled in production cloud mode.');
    }
    if (config.PAT_AUTH_ENABLED === true) {
      throw new Error('INVALID_CONFIG: PAT_AUTH_ENABLED cannot be enabled in production cloud mode.');
    }
    if (config.AUTH_MODE !== 'oidc') {
      throw new Error('INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode.');
    }
    if (config.MODEL_GATEWAY_MODE === 'mock') {
      throw new Error('INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode.');
    }
    if (config.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE === true) {
      throw new Error('INVALID_CONFIG: APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE cannot be enabled in production cloud mode.');
    }
    if (config.APP_GAME_ARCHIVE_IMPORT_ENABLED === true) {
      throw new Error('INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode.');
    }
    const hasPilotUrls = Boolean(config.PILOT_URLS?.split(',').some((entry) => entry.trim().length > 0));
    if (hasPilotUrls && !config.PILOT_GRANT_ENCRYPTION_KEY) {
      throw new Error(
        'INVALID_CONFIG: PILOT_GRANT_ENCRYPTION_KEY is required in production cloud mode when PILOT_URLS is configured.',
      );
    }
    if (hasPilotUrls && !config.PILOT_OAUTH_CLIENT_SECRET) {
      throw new Error(
        'INVALID_CONFIG: PILOT_OAUTH_CLIENT_SECRET is required in production cloud mode when PILOT_URLS is configured.',
      );
    }
    if (config.WORKER_ROLE === 'api') {
      if (!config.PREVIEW_PUBLIC_ORIGIN) {
        throw new Error(
          'INVALID_CONFIG: PREVIEW_PUBLIC_ORIGIN must be configured in production cloud mode to isolate previews from the app origin.',
        );
      }
      if (new URL(config.PREVIEW_PUBLIC_ORIGIN).origin === new URL(config.APP_PUBLIC_ORIGIN).origin) {
        throw new Error(
          'INVALID_CONFIG: PREVIEW_PUBLIC_ORIGIN must be strictly cross-origin from APP_PUBLIC_ORIGIN in production cloud mode.',
        );
      }
    }
  }

  // Hard production safety latch: never allow dev auth bypass in production unless explicitly overridden.
  if (config.NODE_ENV === 'production' && config.AUTH_MODE === 'dev' && !config.ALLOW_INSECURE_DEV_AUTH) {
    throw new Error(
      'INSECURE_CONFIG: Refusing startup with NODE_ENV=production and AUTH_MODE=dev. Set AUTH_MODE=oidc, or explicitly set ALLOW_INSECURE_DEV_AUTH=true only for non-production sandboxes.',
    );
  }

  // OIDC requirements on API role.
  if (config.WORKER_ROLE === 'api' && config.AUTH_MODE === 'oidc') {
    const missing: string[] = [];
    if (!config.OIDC_ISSUER) missing.push('OIDC_ISSUER');
    if (!config.OIDC_CLIENT_ID) missing.push('OIDC_CLIENT_ID');
    if (!config.SESSION_SECRET || config.SESSION_SECRET.length < 32) {
      missing.push('SESSION_SECRET (minimum 32 characters)');
    }
    if (missing.length > 0) {
      throw new Error(`INVALID_CONFIG: AUTH_MODE=oidc requires ${missing.join(', ')}`);
    }
  }

  // OpenDesign internal token requirement when live gateway mode is active on api or media worker.
  if (
    (config.WORKER_ROLE === 'api' || config.WORKER_ROLE === 'media') &&
    config.MODEL_GATEWAY_MODE === 'opendesign' &&
    !config.OPENDESIGN_INTERNAL_API_TOKEN &&
    !config.OPENDESIGN_S2S_API_KEY
  ) {
    throw new Error(
      'INVALID_CONFIG: MODEL_GATEWAY_MODE=opendesign requires OPENDESIGN_INTERNAL_API_TOKEN (or OPENDESIGN_S2S_API_KEY; set MODEL_GATEWAY_MODE=mock for local dev/tests).',
    );
  }

  if (config.SENTRY_WEB_DSN && !parseSentryDsn(config.SENTRY_WEB_DSN)) {
    throw new Error(
      'INVALID_CONFIG: SENTRY_WEB_DSN must be a valid Sentry DSN URL (https://<public-key>@<host>/<project-id>, or loopback http:// for local testing).',
    );
  }

  if (config.APP_TRACERT_SPM_A && parseTracertSpmA(config.APP_TRACERT_SPM_A) === null) {
    throw new Error(
      'INVALID_CONFIG: APP_TRACERT_SPM_A must be a positive safe integer or a non-empty string up to 256 characters.',
    );
  }

  if (config.APP_TRACERT_ENDPOINT && parseTracertEndpoint(config.APP_TRACERT_ENDPOINT) === null) {
    throw new Error(
      'INVALID_CONFIG: APP_TRACERT_ENDPOINT must be an HTTPS URL, loopback HTTP URL, or same-origin path without query/hash.',
    );
  }

  if (
    config.PUBLIC_CLARITY_PROJECT_ID &&
    !isClarityDisabledValue(config.PUBLIC_CLARITY_PROJECT_ID) &&
    parseClarityProjectId(config.PUBLIC_CLARITY_PROJECT_ID) === null
  ) {
    throw new Error(
      'INVALID_CONFIG: PUBLIC_CLARITY_PROJECT_ID must be 6-32 ASCII alphanumeric characters (or "off" to disable).',
    );
  }

  // Tracking v2 Gate 1 & Gate 2: strict 3-state env, container fail-fast, key isolation.
  const runtimeVars = new RuntimeEnv(env);
  const trackingFlag = (runtimeVars.get('trackingEnabled') ?? '').toLowerCase();
  const posthogToken = runtimeVars.get('posthogToken') || runtimeVars.get('posthogKey') || '';
  const trackingLockedOff = cloudTrackingLockReason(env) !== null;
  const posthogRequested =
    !trackingLockedOff && (trackingFlag === '1' || trackingFlag === 'true') && Boolean(posthogToken);
  const explicitClarityConfigured = Boolean(parseClarityProjectId(config.PUBLIC_CLARITY_PROJECT_ID));
  const hasTrackingSink =
    !trackingLockedOff &&
    (Boolean(config.APP_TRACERT_SPM_A) || explicitClarityConfigured || posthogRequested);
  const envGate = resolveTrackingEnvironmentGate({
    rawTrackingEnv: config.APP_TRACKING_ENV ?? runtimeVars.raw('trackingEnv'),
    nodeEnv: config.NODE_ENV,
    publicOrigin: runtimeVars.raw('publicOrigin'),
    prodHostAllowlist: parseProdHostList(config.APP_TRACKING_PROD_HOSTS),
    hasAnySinkConfigured: hasTrackingSink,
    activeApiKey: posthogRequested ? posthogToken : undefined,
    prodApiKey: config.APP_TRACKING_PROD_API_KEY,
    nonProdApiKey: config.APP_TRACKING_NONPROD_API_KEY,
  });
  if (envGate.startupError) {
    throw new Error(`INVALID_CONFIG: ${envGate.startupError}`);
  }

  if (config.GAME_RUNTIME_TRACERT_SPM_A) {
    const parsedGameSpmA = Number(config.GAME_RUNTIME_TRACERT_SPM_A);
    if (!/^[1-9]\d*$/.test(config.GAME_RUNTIME_TRACERT_SPM_A) || !Number.isSafeInteger(parsedGameSpmA)) {
      throw new Error(
        'INVALID_CONFIG: GAME_RUNTIME_TRACERT_SPM_A must be a positive safe integer.',
      );
    }
    // Player-runtime events (opengame-sdk) must stay on their own Tracert site. Reusing the creator
    // site mixes player and creator traffic so neither can be counted by site.
    const creatorSites = new Set<string>([String(CREATOR_TRACERT_SPM_A)]);
    const configuredCreatorSite = config.APP_TRACERT_SPM_A ? parseTracertSpmA(config.APP_TRACERT_SPM_A) : null;
    if (configuredCreatorSite !== null) creatorSites.add(String(configuredCreatorSite));
    if (creatorSites.has(String(parsedGameSpmA))) {
      throw new Error(
        'INVALID_CONFIG: GAME_RUNTIME_TRACERT_SPM_A must differ from the creator Tracert site '
          + `(APP_TRACERT_SPM_A or the built-in creator site ${CREATOR_TRACERT_SPM_A}).`,
      );
    }
  }

  if (config.GAME_RUNTIME_TRACERT_ENDPOINT) {
    const parsedEndpoint = parseTracertEndpoint(config.GAME_RUNTIME_TRACERT_ENDPOINT);
    if (!parsedEndpoint || parsedEndpoint.startsWith('/')) {
      throw new Error(
        'INVALID_CONFIG: GAME_RUNTIME_TRACERT_ENDPOINT must be an absolute HTTPS URL (or loopback HTTP URL for local testing) without query/hash.',
      );
    }
  }

  const gameShelfConfigured = Boolean(shelfAddress(env));
  assertCloudInternalSdks({
    cloud: config.APP_DEPLOYMENT_MODE === 'cloud',
    required: isProductionCloud || gameShelfConfigured || Boolean(config.PILOT_URLS?.split(',').some(entry => entry.trim())),
  });

  return Object.freeze({
    ...config,
    isProductionCloud,
    ...(gameTestVerifier && { gameTestVerifier }),
    objectStorageConfigured: Boolean(env.S3_BUCKET || config.S3_ENDPOINT || config.S3_ACCESS_KEY_ID),
    gameShelfConfigured,
  });
}

export function isProductionCloudConfig(config: Pick<AppConfig, 'APP_DEPLOYMENT_MODE' | 'APP_TRACKING_ENV' | 'NODE_ENV' | 'isProductionCloud'>): boolean {
  if (typeof config.isProductionCloud === 'boolean') return config.isProductionCloud;
  const tracking = (config.APP_TRACKING_ENV ?? '').trim().toLowerCase();
  return config.APP_DEPLOYMENT_MODE === 'cloud' && (tracking === 'production' || tracking === 'prod' || (!NON_PROD_CLOUD_TRACKING_ENVS.has(tracking) && config.NODE_ENV === 'production'));
}

export function gamePlayOrigins(config: AppConfig) {
  return {
    appOrigin: config.APP_PUBLIC_ORIGIN,
    previewOrigin: config.PREVIEW_PUBLIC_ORIGIN,
    publicTemplateExtraFrameAncestors: config.GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS,
  };
}

/** A credential-bearing app must not share its cookie hostname with executable user content. */
export function hasIsolatedStudioContentOrigins(config: Pick<AppConfig,
  'APP_PUBLIC_ORIGIN' | 'PREVIEW_PUBLIC_ORIGIN' | 'WEB_PUBLISH_PUBLIC_ORIGIN' | 'APP_GAME_PREVIEW_ORIGIN'
>): boolean {
  const app = normalizeStrictHttpsCspOrigin(config.APP_PUBLIC_ORIGIN);
  const preview = normalizeStrictHttpsCspOrigin(config.PREVIEW_PUBLIC_ORIGIN);
  if (!app || !preview) return false;
  const hostname = new URL(app).hostname;
  const contentOrigins = [preview, config.WEB_PUBLISH_PUBLIC_ORIGIN, config.APP_GAME_PREVIEW_ORIGIN].filter((origin): origin is string => Boolean(origin));
  return contentOrigins.every(raw => {
    const origin = normalizeStrictHttpsCspOrigin(raw);
    return origin !== null && new URL(origin).hostname !== hostname;
  });
}

/**
 * The bridge serves cloud games when Shelf keeps them, or when a data directory holds them. With Shelf the data
 * directory is only a pod-local cache and may be left unset (OPEND-6399).
 */
export function isCloudBridgeEnabled(config: Pick<AppConfig, 'APP_DATA_DIR' | 'gameShelfConfigured'>): boolean {
  return Boolean(config.APP_DATA_DIR || config.gameShelfConfigured);
}

/** The bridge's working directory: `APP_DATA_DIR`, or a pod-local directory under the system temporary directory. */
export function cloudDataRoot(config: Pick<AppConfig, 'APP_DATA_DIR'>): string {
  return config.APP_DATA_DIR ?? path.join(os.tmpdir(), 'opengame-cloud');
}

let cachedConfig: AppConfig | null = null;

function parseChannelCredentialKeyring(raw: string | undefined, legacy: string | undefined): Map<number, string> {
  const entries = new Map<number, string>();
  if (legacy) entries.set(1, legacy);
  if (!raw) return entries;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    for (const [version, key] of Object.entries(value)) if (/^[0-9]+$/.test(version) && typeof key === 'string' && key.length >= 32) entries.set(Number(version), key);
    return entries;
  } catch {
    // fail-open: accept compact v1:key,v2:key format when JSON parsing fails.
  }
  for (const item of raw.split(',')) {
    const match = item.trim().match(/^(?:v)?(\d+):(.{32,})$/);
    if (match) entries.set(Number(match[1]), match[2]);
  }
  return entries;
}

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    cachedConfig = parseConfig(process.env);
  }
  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}
