/**
 * The single entry point for the product's own environment variables (OPEND-6019).
 *
 * Every variable is registered once in `ENV`. Code reads and writes these variables only through
 * `RuntimeEnv`; the repository check (`scripts/check-runtime-env.ts`) rejects direct access
 * anywhere else and rejects the retired `MOTION_*`, `OPENMOTION_*`, `OM_*` and `OPENGAME_*` names.
 *
 * Naming: standard names keep their usual form (`PORT`, `HOST`). Product settings use the `APP_`
 * prefix followed by an area and a name. Secrets end in `_KEY` or `_TOKEN`; a path to a file that
 * holds a secret ends in `_FILE`.
 *
 * Plain TypeScript with erasable syntax only, so Node runs it directly (scripts, server) and the
 * desktop and integration bundles include it. It never touches `process` when it is absent, so a
 * shared module that imports it can still load in the browser.
 */

export type EnvSource = Record<string, string | undefined>;

export const ENV = {
  // Server, workspace and Agent runtime
  port: 'PORT',
  previewMaxBuilds: 'APP_PREVIEW_MAX_BUILDS',
  host: 'HOST',
  dataDir: 'APP_DATA_DIR',
  accountDir: 'APP_ACCOUNT_DIR',
  deploymentMode: 'APP_DEPLOYMENT_MODE',
  publicOrigin: 'APP_PUBLIC_ORIGIN',
  allowedHosts: 'APP_ALLOWED_HOSTS',
  bindHost: 'APP_BIND_HOST',
  containerName: 'APP_CONTAINER_NAME',
  disableLocalDirect: 'APP_DISABLE_LOCAL_DIRECT',
  mcpRequireAuth: 'APP_MCP_REQUIRE_AUTH',
  mcpManagementTokenFile: 'APP_MCP_MANAGEMENT_TOKEN_FILE',
  publishApprovalTokenFile: 'APP_PUBLISH_APPROVAL_TOKEN_FILE',
  headless: 'APP_HEADLESS',
  openBrowser: 'APP_OPEN_BROWSER',
  browserPath: 'APP_BROWSER_PATH',
  parentPid: 'APP_PARENT_PID',
  sharedEditor: 'APP_SHARED_EDITOR',
  editorLockFd: 'APP_EDITOR_LOCK_FD',
  fontsDir: 'APP_FONTS_DIR',
  product: 'APP_PRODUCT',
  accountCli: 'APP_ACCOUNT_CLI',
  capabilityConfigUrl: 'APP_CAPABILITY_CONFIG_URL',
  cloudShareViewerOrigin: 'APP_CLOUD_SHARE_VIEWER_ORIGIN',
  hostAgent: 'APP_HOST_AGENT',
  onboardingLanguage: 'APP_ONBOARDING_LANGUAGE',
  codexSocket: 'APP_CODEX_SOCKET',
  connectDataDir: 'APP_CONNECT_DATA_DIR',
  skipPublicSkill: 'APP_SKIP_PUBLIC_SKILL',

  // Templates
  templateEnv: 'APP_TEMPLATE_ENV',
  templateLocale: 'APP_TEMPLATE_LOCALE',
  templateResourceId: 'APP_TEMPLATE_RESOURCE_ID',
  templateSource: 'APP_TEMPLATE_SOURCE',
  templateCards: 'APP_TEMPLATE_CARDS',

  // Prism game catalog
  prismEnv: 'APP_PRISM_ENV',
  prismAssetsEnv: 'APP_PRISM_ASSETS_ENV',
  prismTemplateDir: 'APP_PRISM_TEMPLATE_DIR',
  prismCacheDir: 'APP_PRISM_CACHE_DIR',
  prismBundleIndex: 'APP_PRISM_BUNDLE_INDEX',
  externalFeedUrl: 'APP_EXTERNAL_FEED_URL',
  marketTrendsUrl: 'APP_MARKET_TRENDS_URL',
  trendBoardUrl: 'APP_TREND_BOARD_URL',
  feedsOffline: 'APP_FEEDS_OFFLINE',
  communityFeedUrl: 'APP_COMMUNITY_FEED_URL',
  prismInternalOrigin: 'APP_PRISM_INTERNAL_ORIGIN',

  // OpenGame's game Skills package in Prism, given to new cloud Agent sessions
  pilotSkillsResourceId: 'APP_PILOT_SKILLS_RESOURCE_ID',
  pilotSkillsVersion: 'APP_PILOT_SKILLS_VERSION',
  pilotAllowEvalSkillOverride: 'APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE',
  localAgentEnabled: 'APP_LOCAL_AGENT_ENABLED',
  gameArchiveImportEnabled: 'APP_GAME_ARCHIVE_IMPORT_ENABLED',
  tvAdvancedActions: 'APP_TV_ADVANCED_ACTIONS',

  // Optional service-to-service storage for cloud Remix projects.
  shelfUrl: 'APP_SHELF_URL',
  shelfServiceToken: 'APP_SHELF_SERVICE_TOKEN',
  shelfClientTimeoutMs: 'APP_SHELF_CLIENT_TIMEOUT_MS',

  // Media worker queue & concurrency caps (OPEND-7848)
  mediaQueuedCap: 'APP_MEDIA_QUEUED_CAP_PER_WORKSPACE',
  mediaRunningCap: 'APP_MEDIA_RUNNING_CAP_PER_WORKSPACE',
  mediaBusyQueueWindowMs: 'APP_MEDIA_BUSY_QUEUE_WINDOW_MS',

  // Hand-off between the product's own processes
  mcpUrl: 'APP_MCP_URL',
  mcpToken: 'APP_MCP_TOKEN',
  mcpRelayTimeoutMs: 'APP_MCP_RELAY_TIMEOUT_MS',
  bridgeServer: 'APP_BRIDGE_SERVER',
  bridgeToken: 'APP_BRIDGE_TOKEN',
  bridgeRunId: 'APP_BRIDGE_RUN_ID',
  bridgeToolsB64: 'APP_BRIDGE_TOOLS_B64',

  // Source installation updates
  autoUpdate: 'APP_AUTO_UPDATE',
  updateBranch: 'APP_UPDATE_BRANCH',
  updateRemote: 'APP_UPDATE_REMOTE',
  updateCheckIntervalMs: 'APP_UPDATE_CHECK_INTERVAL_MS',

  // Telemetry and tracking
  telemetry: 'APP_TELEMETRY',
  trackingEnabled: 'APP_TRACKING_ENABLED',
  trackingEnv: 'APP_TRACKING_ENV',
  trackingInstallationId: 'APP_TRACKING_INSTALLATION_ID',
  testRedisUrl: 'APP_TEST_REDIS_URL',
  trackingTestRunId: 'APP_TRACKING_TEST_RUN_ID',
  cloudTrackingFull: 'APP_CLOUD_TRACKING_FULL',
  posthogHost: 'APP_POSTHOG_HOST',
  posthogKey: 'APP_POSTHOG_KEY',
  posthogToken: 'APP_POSTHOG_TOKEN',
  geoip: 'APP_GEOIP',
  tracertEndpoint: 'APP_TRACERT_ENDPOINT',
  tracertSpmA: 'APP_TRACERT_SPM_A',
  llmTraceSampleRate: 'APP_LLM_TRACE_SAMPLE_RATE',

  // 3D generation providers
  budgetCap3dUnits: 'APP_3D_BUDGET_CAP_UNITS',
  tripoEnabled: 'APP_TRIPO_ENABLED',
  tripoApiKey: 'APP_TRIPO_API_KEY',
  tripoKeyFile: 'APP_TRIPO_KEY_FILE',
  tripoBaseUrl: 'APP_TRIPO_BASE_URL',
  tripoTimeoutMs: 'APP_TRIPO_TIMEOUT_MS',
  worldEnabled: 'APP_WORLD_ENABLED',
  worldApiKey: 'APP_WORLD_API_KEY',
  worldKeyFile: 'APP_WORLD_KEY_FILE',
  worldBaseUrl: 'APP_WORLD_BASE_URL',

  // Desktop app
  desktopApp: 'APP_DESKTOP_APP',
  desktopChannel: 'APP_DESKTOP_CHANNEL',
  desktopLogDir: 'APP_DESKTOP_LOG_DIR',
  desktopStudioUrl: 'APP_DESKTOP_STUDIO_URL',
  desktopUpdateUrl: 'APP_DESKTOP_UPDATE_URL',
  desktopForceSignin: 'APP_DESKTOP_FORCE_SIGNIN',
  desktopAllowedEnvDomains: 'APP_DESKTOP_ALLOWED_ENV_DOMAINS',
  desktopDevtools: 'APP_DESKTOP_DEVTOOLS',
  desktopSentryDsn: 'APP_DESKTOP_SENTRY_DSN',
  linuxNativeFrame: 'APP_LINUX_NATIVE_FRAME',
  nodeBinary: 'APP_NODE_BINARY',

  // DeepSeek dsh integration
  dshHome: 'APP_DSH_HOME',
  dshPort: 'APP_DSH_PORT',

  // Local development
  desktopDevUrl: 'APP_DESKTOP_DEV_URL',
  devOpentvApiOrigin: 'APP_DEV_OPENTV_API_ORIGIN',
  devOpentvWebOrigin: 'APP_DEV_OPENTV_WEB_ORIGIN',
  devWorkflowAppsApiOrigin: 'APP_DEV_WORKFLOW_APPS_API_ORIGIN',
  devWorkflowAppsWebOrigin: 'APP_DEV_WORKFLOW_APPS_WEB_ORIGIN',
  sessionResolveToken: 'APP_SESSION_RESOLVE_TOKEN',
  desktopApiUrl: 'APP_DESKTOP_API_URL',
  devBackendPort: 'APP_DEV_BACKEND_PORT',
  devBackendProxy: 'APP_DEV_BACKEND_PROXY',
  devVitePort: 'APP_DEV_VITE_PORT',
  devStudioBackend: 'APP_DEV_STUDIO_BACKEND',
  devLocalBackend: 'APP_DEV_LOCAL_BACKEND',
  devOpenDesignApiOrigin: 'APP_DEV_OPENDESIGN_API_ORIGIN',
  remoteStudioOrigin: 'APP_REMOTE_STUDIO_ORIGIN',
  remoteStudioCookie: 'APP_REMOTE_STUDIO_COOKIE',
  remoteStudioToken: 'APP_REMOTE_STUDIO_TOKEN',
} as const satisfies Record<string, string>;

export type EnvKey = keyof typeof ENV;

export type DeploymentMode = 'local' | 'hybrid' | 'cloud';

/** Every registered key, in registration order. */
export const ENV_KEYS = Object.keys(ENV) as EnvKey[];

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

function defaultSource(): EnvSource {
  const proc = (globalThis as { process?: { env?: EnvSource } }).process;
  return proc?.env ?? {};
}

export class RuntimeEnv {
  private readonly explicitSource: EnvSource | undefined;

  /** Without a source, every access reads the current `process.env`, even after it is replaced. */
  constructor(source?: EnvSource) {
    this.explicitSource = source;
  }

  get source(): EnvSource {
    return this.explicitSource ?? defaultSource();
  }

  /** The name of a variable, for messages and generated configuration text. */
  static nameOf(key: EnvKey): string {
    return ENV[key];
  }

  /** Environment entries that hand the given values to a child process or an Agent host configuration. */
  static childEnv(values: Partial<Record<EnvKey, string | number | undefined | null>>): Record<string, string> {
    const entries: Record<string, string> = {};
    for (const [key, value] of Object.entries(values) as [EnvKey, string | number | undefined | null][]) {
      if (value === undefined || value === null) continue;
      entries[ENV[key]] = String(value);
    }
    return entries;
  }

  /** A view over another set of variables, such as a child process environment or a test fixture. */
  with(source: EnvSource): RuntimeEnv {
    return new RuntimeEnv(source);
  }

  /** The configured value, trimmed; an empty value counts as not configured. */
  get(key: EnvKey): string | undefined {
    return this.source[ENV[key]]?.trim() || undefined;
  }

  /** The configured value without trimming, for values where whitespace matters. */
  raw(key: EnvKey): string | undefined {
    const value = this.source[ENV[key]];
    return value === '' ? undefined : value;
  }

  has(key: EnvKey): boolean {
    return this.get(key) !== undefined;
  }

  /** Whether the variable is present, even with an empty value (an explicit empty setting). */
  isSet(key: EnvKey): boolean {
    return this.source[ENV[key]] !== undefined;
  }

  /** `1`, `true`, `yes` or `on` turn a switch on; `0`, `false`, `no` or `off` turn it off; anything else uses the fallback. */
  bool(key: EnvKey, fallback = false): boolean {
    const value = this.get(key)?.toLowerCase();
    if (value === undefined) return fallback;
    if (TRUE_VALUES.has(value)) return true;
    if (FALSE_VALUES.has(value)) return false;
    return fallback;
  }

  /** Concurrent preview document builds per API process, from one to eight. */
  previewMaxBuilds(warn: (message: string) => void = console.warn): number {
    const fallback = 3;
    const value = this.source[ENV.previewMaxBuilds];
    if (value === undefined) return fallback;
    if (/^[1-8]$/.test(value)) return Number(value);
    warn(`Invalid ${ENV.previewMaxBuilds}, expected an integer from 1 to 8. Using ${fallback}.`);
    return fallback;
  }

  /** A finite number, or the fallback when the variable is unset or not a number. */
  number(key: EnvKey, fallback: number): number;
  number(key: EnvKey, fallback?: undefined): number | undefined;
  number(key: EnvKey, fallback?: number): number | undefined {
    const value = this.get(key);
    if (value === undefined) return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  /** Comma-separated values, trimmed, without empty entries. */
  list(key: EnvKey): string[] {
    return (this.get(key) ?? '').split(',').map(item => item.trim()).filter(Boolean);
  }

  /** Where this server runs; anything other than `cloud` or `hybrid` is a local installation. */
  deploymentMode(): DeploymentMode {
    const value = this.get('deploymentMode')?.toLowerCase();
    return value === 'cloud' || value === 'hybrid' ? value : 'local';
  }

  /** Sets a variable in this source; `undefined` removes it. */
  set(key: EnvKey, value: string | number | undefined): void {
    if (value === undefined) delete this.source[ENV[key]];
    else this.source[ENV[key]] = String(value);
  }

  /** Sets a variable only when it is not configured yet. */
  setDefault(key: EnvKey, value: string | number): void {
    if (!this.has(key)) this.set(key, value);
  }
}

/**
 * The data directory name used by source installations before the `APP_` rename. Agent host registrations
 * written by those installations may still pass it, so local installations keep honouring it.
 */
export const LEGACY_DATA_DIR_NAME = 'MOTION_DATA_DIR';

/**
 * Local-only compatibility for installations that set the legacy data directory variable: when the
 * deployment is not cloud, the current variable is unset and the legacy one holds a path, the current
 * variable takes that path so projects stay where they were. The current variable always wins, and cloud
 * deployments never read the legacy name. Returns whether the source was changed.
 */
export function adoptLegacyDataDir(source: EnvSource): boolean {
  const vars = new RuntimeEnv(source);
  const legacy = source[LEGACY_DATA_DIR_NAME]?.trim();
  if (!legacy || vars.isSet('dataDir') || vars.deploymentMode() === 'cloud') return false;
  vars.set('dataDir', legacy);
  return true;
}

/** The environment of this process. */
export const runtimeEnv = new RuntimeEnv();

// Applied once to this process before any module reads the data directory; child processes inherit it.
// Without a process (browser bundles) the source is a fresh empty object and nothing changes.
adoptLegacyDataDir(runtimeEnv.source);
