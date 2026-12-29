import type { TrackingIdentity, SaveInstallationAttributionOptions, RequestTrackingContext, BrowserRuntimeConfigOptions, OpenTvTrackerOptions } from './tracking-inputs.ts';
export type { TrackingIdentity, SaveInstallationAttributionOptions, RequestTrackingContext, BrowserRuntimeConfigOptions, OpenTvTrackerOptions } from './tracking-inputs.ts';
import type { TurnFinished, ToolCallFinished, GenerationFinished, ExportFinished, WorkCreated, WorkflowRunFinished } from './tracking-inputs.ts';
import { preferenceVersion, readTelemetryPreferenceFileSync } from './tracking-preference.ts';
import { telemetryConsent } from '../../../packages/opentv-shared/telemetry-consent.ts';
import { AUTH_STAGES, LOGIN_ERRORS, type AuthStage, type LoginError } from '../../../packages/opentv-shared/account-login.ts';
import { endpoints } from '../../../packages/opentv-shared/api-environment.ts';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { TracertNode, type FlushResult } from '@powerformer/lens/plugins/tracert/node';
import packageJson from '../package.json' with { type: 'json' };
import defaultTrackingConfig from '../../../packages/opentv-shared/tracking-config.json' with { type: 'json' };
import { resolveMachineDeviceId } from './machine-id.ts';
import {
  identityToUtmTouch,
  loadOrCreateTrackingIdentity,
  readTrackingIdentitySync,
  replaceIdentityFileAtomic,
  resolveStartupInstallUtm,
  serializeIdentityPayload,
  writeIdentityFileExclusive,
} from './tracking-identity.ts';
export { readTrackingIdentitySync } from './tracking-identity.ts';
import {
  buildUtmContextAttribution,
  buildUtmEventProperties,
  classifyTrackingError,
  isAutomatedTestRuntime,
  isAutomatedUserAgent,
  isDevModeTelemetryDisabled,
  isLocalDevPortHost,
  isTelemetryForceDisabled,
  normalizeFeedbackReasons,
  normalizeTracertEnvironment,
  normalizeTrackingModelId,
  normalizeTrackingProvider,
  normalizeTrackingTemplateId,
  OPENTV_FIRST_REFERRING_DOMAIN_HEADER,
  OPENTV_FIRST_UTM_HEADERS,
  OPENTV_PRODUCT,
  OPENTV_REFERRING_DOMAIN_HEADER,
  OPENTV_UTM_HEADERS,
  OPENTV_UTM_SCOPE_HEADER,
  parseOpenTvHookId,
  parseTracertEndpoint,
  parseTracertSpmA,
  parseTrackingUuid,
  parseUtmParamValue,
  sanitizeTrackingProperties,
  sanitizeUtmTouch,
  toTrackingWorkId,
  TRACERT_ANON_HEADER,
  TRACERT_SESSION_HEADER,
  TRACKING_UUID_RE,
  UTM_PARAM_KEYS,
  type BrowserTrackingRuntimeConfig,
  type OpenTvHookId,
  type TracertEnvironment,
  type TrackingConfigFile,
  type TrackingLockReason,
  type TrackingSurface,
  type UtmHeaderScope,
  type UtmTouch,
} from '../../../packages/opentv-shared/tracking-config.ts';

declare const __OPENTV_UPDATE_CHANNEL__: 'stable' | 'test' | 'none';

function runtimePlatform(arch: string = process.arch) {
  return {
    platform: process.platform,
    arch,
    release_channel: typeof __OPENTV_UPDATE_CHANNEL__ === 'undefined' ? 'standalone'
      : __OPENTV_UPDATE_CHANNEL__ === 'stable' ? 'stable' : 'candidate',
    // A custom kernel suffix can contain a hostname or a local build label.
    os_version: os.release().match(/^\d+(?:\.\d+){0,3}/)?.[0] ?? 'unknown',
  };
}

const DEFAULT_TRACKING_CONFIG: TrackingConfigFile = defaultTrackingConfig;
const MAX_HEADER_ID_LENGTH = 256;
const MAX_APP_VERSION_LENGTH = 128;

interface ResolvedTrackerRuntime {
  readonly spmA: string | number | null;
  readonly browserEndpoint: string | null;
  readonly nodeEndpoint: string | null;
  readonly environment: TracertEnvironment | null;
  readonly appVersion: string;
  readonly locked: boolean;
  readonly reason: TrackingLockReason;
  readonly configured: boolean;
}

function readPackageVersion(): string {
  const pkg = packageJson as { version?: unknown };
  return typeof pkg?.version === 'string' && pkg.version.trim()
    ? pkg.version.trim()
    : '0.1.0';
}

function defaultTrackingConfigDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const cfgPath = env.OPENTV_CONFIG_PATH?.trim();
  if (cfgPath) return path.dirname(path.resolve(cfgPath));
  const cfgDir = env.OPENTV_CONFIG_DIR?.trim();
  if (cfgDir) return path.resolve(cfgDir);
  return path.join(os.homedir(), '.opentv');
}

/**
 * Explicit installation attribution writer (e.g. `npm run setup -- --utm-source <name>`).
 * Strictly honors spmA/telemetry/DNT/test-runtime fail-closed gates and preserves installation_id.
 * An explicit install without utm_source retains any existing saved attribution without mixing partial fields.
 */
export function saveInstallationAttribution(
  configDir: string,
  utm: UtmTouch | null | undefined,
  options: SaveInstallationAttributionOptions = {},
): TrackingIdentity | null {
  const env = options.env ?? process.env;
  const execArgv = options.execArgv ?? process.execArgv;
  const runtime = resolveRuntime({
    env,
    execArgv,
    forceAllowInTests: options.forceAllowInTests,
  });
  if (!runtime.configured || runtime.locked) return null;

  const configFilePath = options.configFilePath ?? path.join(configDir, 'config.json');
  const pref = readTelemetryPreferenceFileSync(configFilePath);
  if (!pref.telemetryEnabled) return null;

  const safeUtm = sanitizeUtmTouch(utm);
  const existing = readTrackingIdentitySync(configDir);
  // Require an explicit utm_source before creating or updating install attribution
  // so partial fields (e.g. --utm-medium alone) never freeze utm_source as null.
  if (!safeUtm?.utm_source) {
    return existing;
  }

  const filePath = path.join(configDir, 'tracking-identity.json');
  if (!existing) {
    const created: TrackingIdentity = Object.freeze({
      installation_id: randomUUID(),
      utm_source: safeUtm.utm_source,
      ...(safeUtm.utm_medium ? { utm_medium: safeUtm.utm_medium } : {}),
      ...(safeUtm.utm_campaign ? { utm_campaign: safeUtm.utm_campaign } : {}),
      ...(safeUtm.utm_content ? { utm_content: safeUtm.utm_content } : {}),
      ...(safeUtm.utm_term ? { utm_term: safeUtm.utm_term } : {}),
      ...(safeUtm.ref ? { ref: safeUtm.ref } : {}),
      created_at: new Date().toISOString(),
    });
    return writeIdentityFileExclusive(filePath, created);
  }

  const updated: TrackingIdentity = Object.freeze({
    installation_id: existing.installation_id,
    utm_source: safeUtm.utm_source,
    ...(safeUtm.utm_medium ? { utm_medium: safeUtm.utm_medium } : {}),
    ...(safeUtm.utm_campaign ? { utm_campaign: safeUtm.utm_campaign } : {}),
    ...(safeUtm.utm_content ? { utm_content: safeUtm.utm_content } : {}),
    ...(safeUtm.utm_term ? { utm_term: safeUtm.utm_term } : {}),
    ...(safeUtm.ref ? { ref: safeUtm.ref } : {}),
    created_at: existing.created_at,
  });

  if (serializeIdentityPayload(updated) === serializeIdentityPayload(existing)) {
    return existing;
  }
  return replaceIdentityFileAtomic(filePath, updated) ? updated : existing;
}

function sanitizeHeaderId(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_HEADER_ID_LENGTH || /\s/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function extractRequestUtmFromHeaderMap(
  req: Request,
  headerMap: Readonly<Record<(typeof UTM_PARAM_KEYS)[number], string>>,
  referringDomainHeader: string,
): UtmTouch | null {
  const raw: Record<string, string> = {};
  for (const key of UTM_PARAM_KEYS) {
    const val = parseUtmParamValue(key, req.headers.get(headerMap[key]));
    if (val) raw[key] = val;
  }
  const referringDomain = req.headers.get(referringDomainHeader)?.trim().toLowerCase();
  if (referringDomain) {
    raw.referring_domain = referringDomain;
  }
  return Object.keys(raw).length > 0 ? sanitizeUtmTouch(raw) : null;
}

function isRequestDnt(req: Request): boolean {
  return (
    req.headers.get('dnt')?.trim() === '1' ||
    req.headers.get('sec-gpc')?.trim() === '1' ||
    req.headers.get('x-opentv-dnt')?.trim() === '1'
  );
}

function isAutomatedOrLocalDevRequest(req: Request): boolean {
  return (
    isAutomatedUserAgent(req.headers.get('user-agent')) ||
    isLocalDevPortHost(req.headers.get('origin')) ||
    isLocalDevPortHost(req.headers.get('referer')) ||
    isLocalDevPortHost(req.headers.get('x-opentv-dev-origin')) ||
    isLocalDevPortHost(req.headers.get('host'))
  );
}

export function extractRequestTrackingContext(
  req: Request,
  fallbackSurface: TrackingSurface = 'web',
): RequestTrackingContext {
  const sessionId = sanitizeHeaderId(req.headers.get(TRACERT_SESSION_HEADER));
  const anonymousId = sanitizeHeaderId(req.headers.get(TRACERT_ANON_HEADER));
  const rawSurface = req.headers.get('x-opentv-surface')?.trim().toLowerCase();
  const surface: TrackingSurface =
    rawSurface === 'desktop' || rawSurface === 'web' || rawSurface === 'external_mcp'
      ? rawSurface
      : fallbackSurface;
  const dnt = isRequestDnt(req);
  const automatedClient = isAutomatedOrLocalDevRequest(req);
  const headerFirstTouch = extractRequestUtmFromHeaderMap(
    req,
    OPENTV_FIRST_UTM_HEADERS,
    OPENTV_FIRST_REFERRING_DOMAIN_HEADER,
  );
  const headerUtm = extractRequestUtmFromHeaderMap(
    req,
    OPENTV_UTM_HEADERS,
    OPENTV_REFERRING_DOMAIN_HEADER,
  );
  const rawUtmScope = req.headers.get(OPENTV_UTM_SCOPE_HEADER)?.trim().toLowerCase();
  const isLegacyFirstTouchOnly = Boolean(headerUtm && rawUtmScope === 'first_touch');
  const firstTouch = headerFirstTouch ?? (isLegacyFirstTouchOnly ? headerUtm : null);
  const sessionUtm = isLegacyFirstTouchOnly ? null : headerUtm;
  const utmScope: UtmHeaderScope | undefined = sessionUtm
    ? 'session'
    : isLegacyFirstTouchOnly
      ? 'first_touch'
      : undefined;
  return {
    fromRequest: true,
    ...(sessionId ? { sessionId } : {}),
    ...(anonymousId ? { anonymousId } : {}),
    surface,
    ...(dnt ? { dnt: true } : {}),
    ...(automatedClient ? { automatedClient: true } : {}),
    ...(firstTouch ? { firstTouch } : {}),
    ...(sessionUtm ? { utm: sessionUtm } : {}),
    ...(utmScope ? { utmScope } : {}),
  };
}

function resolveRuntime(options: OpenTvTrackerOptions): ResolvedTrackerRuntime {
  const env = options.env ?? process.env;
  const execArgv = options.execArgv ?? process.execArgv;
  const argv = options.argv ?? process.argv;
  const appVersion = (
    options.appVersion?.trim() ||
    env.OPENTV_APP_VERSION?.trim() ||
    readPackageVersion()
  ).slice(0, MAX_APP_VERSION_LENGTH);

  const disabled = (reason: TrackingLockReason): ResolvedTrackerRuntime => ({
    spmA: null, browserEndpoint: null, nodeEndpoint: null, environment: null, appVersion,
    locked: reason === 'environment', reason, configured: false,
  });
  if (!endpoints.tracert || isTelemetryForceDisabled(env)) return disabled('environment');

  const {
    spmA: rawSpmA = env.OPENTV_TRACERT_SPM_A?.trim() || DEFAULT_TRACKING_CONFIG.spmA,
    endpoint: rawEndpoint = env.OPENTV_TRACERT_ENDPOINT?.trim() || endpoints.tracert,
    environment: rawEnv = env.OPENTV_TRACERT_ENV?.trim() || DEFAULT_TRACKING_CONFIG.environment,
  } = options;

  const spmA = parseTracertSpmA(rawSpmA);
  const browserEndpoint = parseTracertEndpoint(rawEndpoint, { allowRelative: true });
  const nodeEndpoint = parseTracertEndpoint(rawEndpoint, { allowRelative: false });
  const environment = normalizeTracertEnvironment(rawEnv);

  // Managed MCP launchers inherit NODE_ENV and omit the sidecar's packaged flag.
  const bundled = typeof __OPENTV_UPDATE_CHANNEL__ !== 'undefined';
  const devDisabled = isDevModeTelemetryDisabled(env, argv, environment, bundled);
  // A site ID or test fixture override must never opt automation into production.
  const testDisabled = options.forceAllowInTests === true
    ? environment !== 'test'
    : isAutomatedTestRuntime(env, execArgv);
  if (devDisabled || testDisabled || spmA === null || browserEndpoint === null || environment === null) {
    return disabled(devDisabled ? 'dev_mode' : 'unconfigured');
  }

  return {
    spmA,
    browserEndpoint,
    nodeEndpoint,
    environment,
    appVersion,
    locked: false,
    reason: null,
    configured: true,
  };
}

// Desktop needs capture and lifecycle support, but never emits server business events.
export class OpenTvTrackingClient {
  protected readonly runtime: ResolvedTrackerRuntime;
  private readonly localPackage = typeof __OPENTV_UPDATE_CHANNEL__ !== 'undefined' && __OPENTV_UPDATE_CHANNEL__ === 'none';
  protected readonly buildChannel: 'source' | 'stable' | 'candidate';
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly hasCustomEnv: boolean;
  protected readonly configDir: string;
  private readonly configFilePath?: string;
  readonly processSessionId = randomUUID();
  private readonly sdkName: string;
  private readonly fetchImpl?: typeof fetch;
  private readonly flushIntervalMs?: number;
  private readonly batchSize?: number;
  private readonly getUserId?: () => string | null;
  private readonly readMachineId?: () => string | null;
  private readonly startupUtm: UtmTouch | null;
  private machineDeviceIdResolved = false;
  private machineDeviceId: string | null = null;
  protected identity: TrackingIdentity | null = null;
  private telemetryEnabled: boolean;
  private diagnosticsEnabled: boolean;
  private revocation?: number;
  private lastConfigVersion: string | null = null;
  private client: TracertNode | null = null;
  private initFailed = false;
  private closed = false;

  constructor(options: OpenTvTrackerOptions = {}) {
    const env = options.env ?? process.env;
    this.env = env;
    this.hasCustomEnv = options.env !== undefined;
    this.runtime = resolveRuntime({ ...options, env });
    // Bundled stdio MCP can run outside Electron. An unpackaged sidecar explicitly opts out.
    const unpackaged = env.OPENTV_DESKTOP_PACKAGED === '0';
    this.buildChannel = unpackaged || typeof __OPENTV_UPDATE_CHANNEL__ === 'undefined'
      ? 'source' : __OPENTV_UPDATE_CHANNEL__ === 'stable' ? 'stable' : 'candidate';
    this.configFilePath = options.configFilePath;
    this.configDir =
      options.configDir ??
      (options.configFilePath
        ? path.dirname(options.configFilePath)
        : defaultTrackingConfigDir(env));
    this.startupUtm = resolveStartupInstallUtm(this.configDir, env);
    this.sdkName = options.sdkName ?? 'tracert-node';
    this.fetchImpl = options.fetch;
    this.flushIntervalMs = options.flushIntervalMs;
    this.batchSize = options.batchSize;
    this.getUserId = options.getUserId;
    this.readMachineId = options.readMachineId;
    const pref = options.initialTelemetryEnabled === undefined && this.configFilePath
      ? readTelemetryPreferenceFileSync(this.configFilePath)
      : { version: null, ...telemetryConsent({ telemetryEnabled: options.initialTelemetryEnabled }) };
    this.lastConfigVersion = pref.version;
    this.revocation = pref.revocation;
    this.telemetryEnabled = pref.telemetryEnabled;
    this.diagnosticsEnabled = pref.diagnosticsEnabled;
  }

  private syncPreferenceFromDiskIfNeeded(): void {
    if (!this.configFilePath || !this.runtime.configured || this.runtime.locked) return;
    try {
      if (this.lastConfigVersion === preferenceVersion(this.configFilePath)) return;
      const pref = readTelemetryPreferenceFileSync(this.configFilePath);
      this.lastConfigVersion = pref.version;
      this.diagnosticsEnabled = pref.diagnosticsEnabled;
      if (pref.revocation !== this.revocation) this.applyTelemetryEnabled(false);
      this.revocation = pref.revocation;
      this.applyTelemetryEnabled(pref.telemetryEnabled);
    } catch {
      this.lastConfigVersion = null;
      this.diagnosticsEnabled = false;
      this.applyTelemetryEnabled(false);
    }
  }

  protected resolveMachineDeviceIdOnce(): string | null {
    if (!this.machineDeviceIdResolved) {
      this.machineDeviceIdResolved = true;
      this.machineDeviceId = resolveMachineDeviceId({
        env: this.env,
        readRaw: this.readMachineId,
        bypassCache: this.hasCustomEnv,
      });
    }
    return this.machineDeviceId;
  }

  getTrackingIdentity(): TrackingIdentity {
    if (!this.identity) {
      this.identity = loadOrCreateTrackingIdentity(
        this.configDir,
        this.startupUtm,
      );
    }
    return this.identity;
  }

  getInstallationId(): string {
    return this.getTrackingIdentity().installation_id;
  }

  getDeviceId(): string {
    return this.resolveMachineDeviceIdOnce() ?? this.getInstallationId();
  }

  getDesktopTrackingContext() {
    if (!this.isActive()) return undefined;
    return { install_id: this.getInstallationId(), tracert_session_id: this.processSessionId };
  }

  /** Read-only effective installation UTM (never writes tracking-identity.json). */
  getInstallUtmReadOnly(): UtmTouch | null {
    const existing = this.identity ?? readTrackingIdentitySync(this.configDir);
    if (existing) {
      return identityToUtmTouch(existing);
    }
    return this.startupUtm;
  }

  isConfigured(): boolean {
    // Local packages and signed test releases share the public candidate label.
    return this.runtime.configured && (!this.localPackage || this.runtime.environment === 'test');
  }

  isLocked(): boolean {
    return this.runtime.locked;
  }

  isDiagnosticsActive(): boolean {
    return this.isActive('diagnostics');
  }

  isActive(scope: 'tracert' | 'diagnostics' = 'tracert'): boolean {
    this.syncPreferenceFromDiskIfNeeded();
    if (this.closed || this.runtime.locked) return false;
    if (scope === 'diagnostics') return this.runtime.configured && this.diagnosticsEnabled;
    return !this.initFailed && this.isConfigured() && this.telemetryEnabled;
  }

  setTelemetryEnabled(enabled: boolean): void {
    // A settings update may race another writer. Revalidate before the next event.
    this.lastConfigVersion = null;
    this.applyTelemetryEnabled(enabled);
  }

  private applyTelemetryEnabled(enabled: boolean): void {
    this.telemetryEnabled = enabled;
    if (!this.telemetryEnabled && this.client) {
      try {
        this.client.destroy();
      } catch {
        // Ignore teardown failures.
      }
      this.client = null;
    }
  }

  getBrowserRuntimeConfig(): BrowserTrackingRuntimeConfig {
    if (
      !this.isConfigured() ||
      this.runtime.locked ||
      this.runtime.spmA === null ||
      !this.runtime.browserEndpoint ||
      !this.runtime.environment
    ) {
      return Object.freeze({
        enabled: false,
        locked: this.runtime.locked,
        reason: this.runtime.reason ?? 'dev_mode',
        tracert: null,
      });
    }
    const installUtm = this.isActive() ? this.getInstallUtmReadOnly() : null;
    return Object.freeze({
      enabled: true,
      locked: false,
      reason: null,
      tracert: Object.freeze({
        spmA: this.runtime.spmA,
        endpoint: this.runtime.browserEndpoint,
        environment: this.runtime.environment,
        appVersion: this.runtime.appVersion,
        buildChannel: this.buildChannel,
      }),
      ...(installUtm ? { installUtm } : {}),
    });
  }
  private ensureClient(): TracertNode | null {
    if (!this.isActive()) return null;
    if (this.client) return this.client;
    if (
      this.runtime.spmA === null ||
      !this.runtime.nodeEndpoint ||
      !this.runtime.environment
    ) {
      return null;
    }

    try {
      const client: TracertNode = new TracertNode({
        spmA: this.runtime.spmA,
        endpoint: this.runtime.nodeEndpoint,
        environment: this.runtime.environment,
        appVersion: this.runtime.appVersion,
        sdkName: this.sdkName,
        enabled: true,
        defaultProperties: {
          product: OPENTV_PRODUCT,
        },
        beforeSend(draft) {
          return {
            ...draft,
            properties: sanitizeTrackingProperties(draft.properties),
          };
        },
        // beforeSend runs at enqueue only. Gate every batch, timer and retry,
        // including the final drain while capture is already closed.
        fetch: async (url, init) => {
          this.syncPreferenceFromDiskIfNeeded();
          if (!this.telemetryEnabled || this.client !== client) throw new Error('Telemetry disabled');
          return (this.fetchImpl ?? globalThis.fetch)(url, init);
        },
        ...(this.flushIntervalMs !== undefined || this.batchSize !== undefined
          ? {
              transport: {
                ...(this.flushIntervalMs !== undefined ? { flushIntervalMs: this.flushIntervalMs } : {}),
                ...(this.batchSize !== undefined ? { batchSize: this.batchSize } : {}),
              },
            }
          : {}),
      });
      this.client = client;
      return client;
    } catch {
      this.initFailed = true;
      this.client = null;
      return null;
    }
  }

  capture(
    event: string,
    properties?: Record<string, unknown>,
    ctx?: RequestTrackingContext & { eventUuid?: string },
  ): void {
    if (ctx?.dnt) return;
    if (ctx?.automatedClient && this.runtime.environment === 'prod') return;
    try {
      const client = this.ensureClient();
      if (!client) return;
      const identity = this.getTrackingIdentity();
      const deviceId = this.resolveMachineDeviceIdOnce() ?? identity.installation_id;
      const anonymousId = ctx?.anonymousId || deviceId;
      const sessionId = ctx?.sessionId === null ? null : ctx?.sessionId || this.processSessionId;
      // A sidecar process UUID is not a renderer session when SDK headers are absent.
      const joinSession = ctx?.fromRequest ? ctx.sessionId : sessionId;
      const userId = ctx?.userId !== undefined ? ctx.userId : (this.getUserId?.() ?? null);
      const localFirstTouch = identityToUtmTouch(identity);
      const requestFirstTouch = sanitizeUtmTouch(ctx?.firstTouch ?? null);
      const requestUtm = sanitizeUtmTouch(ctx?.utm ?? null);
      const firstTouch = localFirstTouch ?? requestFirstTouch ?? (ctx?.utmScope === 'first_touch' ? requestUtm : null);
      const sessionUtm = ctx?.utmScope === 'first_touch' ? null : requestUtm;
      const utmProps = buildUtmEventProperties({ firstTouch, sessionUtm });
      const utmContext = buildUtmContextAttribution({ firstTouch, sessionUtm });
      const defaultSurface: TrackingSurface =
        this.sdkName === 'tracert-mcp-stdio' ? 'external_mcp' : 'server';
      const platform = runtimePlatform(ctx?.sessionArch);
      const cleanedProps = sanitizeTrackingProperties({
        ...platform,
        product: OPENTV_PRODUCT,
        surface: ctx?.surface ?? defaultSurface,
        ...utmProps,
        ...properties,
        build_channel: this.buildChannel,
        is_packaged: this.buildChannel !== 'source',
      });
      client.capture({
        event, uuid: ctx?.eventUuid,
        identity: { anonymousId, deviceId: anonymousId, sessionId, userId: userId || null },
        context: {
          custom: ctx?.surface === 'desktop'
            ? { ...platform, install_id: identity.installation_id,
                ...(joinSession && TRACKING_UUID_RE.test(joinSession) ? { tracert_session_id: joinSession } : {}) }
            : platform,
          device: { os: platform.platform, os_version: platform.os_version },
          ...(utmContext ? { attribution: sanitizeTrackingProperties(utmContext) } : {}),
        },
        properties: cleanedProps,
      });
    } catch {
      // Telemetry must never break business logic.
    }
  }

  async flush(timeoutMs = 3000): Promise<FlushResult | null> {
    if (!this.isActive() || !this.client) return null;
    try {
      return await this.client.flush({ timeoutMs });
    } catch {
      return null;
    }
  }

  async shutdown(timeoutMs = 3000): Promise<void> {
    if (this.closed) return;
    this.syncPreferenceFromDiskIfNeeded();
    this.closed = true;
    const active = this.client;
    if (!active) return;
    try {
      await active.shutdown({ timeoutMs });
    } catch {
      try {
        active.destroy();
      } catch {
        // Ignore teardown failures.
      }
    } finally {
      this.client = null;
    }
  }
}

// Bound bursts without sampling the pre-existing terminal cost and outcome events.
// Keep counters per tracker and event, never per user, project or execution ID.
function createStartSampler() {
  let resetAt = 0;
  let attempts = 0;
  let sent = 0;
  return (now: number) => {
    if (now >= resetAt) {
      resetAt = now + 60_000;
      attempts = 0;
      sent = 0;
    }
    if (sent >= 120) return false;
    attempts++;
    if (attempts > 60 && attempts % 10 !== 0) return false;
    sent++;
    return true;
  };
}

// Keep the event builders, HTTP request guards, and validation tables out of the desktop startup bundle.
export class OpenTvTracker extends OpenTvTrackingClient {
  private readonly starts = { generation_started: createStartSampler(), export_started: createStartSampler() };

  getDeviceIdReadOnly(): string | null {
    if (!this.isActive()) return null;
    const machineId = this.resolveMachineDeviceIdOnce();
    if (machineId) return machineId;
    return (this.identity ?? readTrackingIdentitySync(this.configDir))?.installation_id ?? null;
  }

  override getBrowserRuntimeConfig(options?: BrowserRuntimeConfigOptions): BrowserTrackingRuntimeConfig {
    if (this.runtime.environment === 'prod' && options?.request && isAutomatedOrLocalDevRequest(options.request)) {
      return Object.freeze({ enabled: false, locked: false, reason: 'dev_mode', tracert: null });
    }
    const base = super.getBrowserRuntimeConfig();
    if (!base.enabled || !base.tracert) return base;
    const requestDnt = Boolean(options?.request && isRequestDnt(options.request));
    if (requestDnt) return Object.freeze({ enabled: true, locked: false, reason: null, tracert: base.tracert });
    const deviceId = options?.includeDeviceId ? this.getDeviceIdReadOnly() : null;
    return deviceId ? Object.freeze({ ...base, deviceId }) : base;
  }

  override capture(event: string, properties?: Record<string, unknown>, ctx?: Parameters<OpenTvTrackingClient['capture']>[2]): void {
    if (event === 'generation_started' || event === 'export_started') {
      if (ctx?.dnt || !this.isActive() || !this.starts[event](performance.now())) return;
    }
    super.capture(event, properties, ctx);
  }

  trackAccountSignInFinished(input: {
    hookId?: OpenTvHookId | string;
    entryId?: string;
    entryOccurredAt?: string;
    outcome: 'success' | 'failure' | 'cancelled' | 'timeout';
    authStage?: AuthStage;
    exitCode?: number;
    durationMs: number;
    error?: unknown;
    ctx?: RequestTrackingContext;
  }): void {
    const hookId = parseOpenTvHookId(input.hookId) ?? 'settings_account_signin';
    const entryId = parseTrackingUuid(input.entryId) ?? randomUUID();
    const entryOccurredAt =
      input.entryOccurredAt && Number.isFinite(Date.parse(input.entryOccurredAt))
        ? new Date(input.entryOccurredAt).toISOString()
        : new Date().toISOString();
    this.capture(
      'account_sign_in_result',
      {
        source_product: OPENTV_PRODUCT,
        source_detail: 'opentv_studio_login',
        hook_id: hookId,
        entry_id: entryId,
        entry_occurred_at: entryOccurredAt,
        outcome: input.outcome,
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        ...(input.authStage && AUTH_STAGES.includes(input.authStage) ? { auth_stage: input.authStage } : {}),
        ...(Number.isInteger(input.exitCode) ? { exit_code: input.exitCode } : {}),
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: LOGIN_ERRORS.includes(input.error as LoginError) ? input.error : classifyTrackingError(input.error) }
          : {}),
      },
      input.ctx,
    );
  }

  trackWorkCreated(input: WorkCreated): void {
    const workId = toTrackingWorkId(input.workId);
    const draftId = input.source === 'home_prompt' ? parseTrackingUuid(input.draftId) : undefined;
    const entryId = input.source === 'seedance_banner' ? parseTrackingUuid(input.entryId) : undefined;
    const templateId = normalizeTrackingTemplateId(input.templateId, input.isOfficialTemplate ?? true);
    this.capture(
      'work_created',
      {
        ...(workId ? { work_id: workId } : {}),
        source: input.source,
        ...(draftId ? { draft_id: draftId } : {}),
        ...(entryId ? { entry_id: entryId } : {}),
        caller: input.caller ?? 'ui',
        ...(input.kind ? { project_kind: input.kind } : {}),
        ...(templateId ? { template_id: templateId } : {}),
        ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}),
      },
      input.ctx,
    );
  }

  trackGenerationFinished(input: GenerationFinished): void {
    const workId = toTrackingWorkId(input.workId);
    const provider = normalizeTrackingProvider(input.modelProvider, input.providerKind);
    // A known kind does not make a custom provider's model names public.
    const model = normalizeTrackingModelId(input.model, input.billingRoute, input.modelProvider);
    const reason = input.outcome !== 'success' ? input.outcome :
      !input.modelProvider && (!input.model || input.model === 'local:previous-frame') ? 'no_model_required' : 'not_reported';
    this.capture(
      'generation_finished',
      {
        generation_id: input.generationId,
        task_id: input.taskId ?? input.generationId,
        task_id_source: input.taskId ? 'platform' : 'local',
        http_status: input.httpStatus,
        requeue_429_count: input.requeues,
        t1_ms: input.stages[0], t2_ms: input.stages[1], t3_ms: input.stages[2],
        t4_ms: input.stages[3], t5_ms: input.stages[4],
        ...(workId ? { work_id: workId } : {}),
        ...(input.chatId ? { chat_id: input.chatId } : {}),
        ...(input.turnId ? { turn_id: input.turnId } : {}),
        ...(input.nodeType ? { node_type: input.nodeType } : {}),
        model: model ?? 'unknown',
        model_provider: provider ?? 'unknown',
        ...(!model ? { model_unknown_reason: input.model ? 'redacted' : reason } : {}),
        ...(!provider ? { model_provider_unknown_reason: reason } : {}),
        billing_route: input.billingRoute ?? 'unknown',
        ...(typeof input.attemptNo === 'number' && input.attemptNo >= 1
          ? { attempt_no: Math.round(input.attemptNo) }
          : {}),
        caller: input.caller ?? 'ui',
        run_scope: input.runScope ?? 'single_node',
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        ...(typeof input.estimatedCostUsd === 'number' && Number.isFinite(input.estimatedCostUsd) && input.estimatedCostUsd >= 0
          ? { estimated_cost_usd: Number(input.estimatedCostUsd.toFixed(6)) }
          : { estimated_cost_usd: 'unknown', estimated_cost_usd_unknown_reason: input.outcome === 'success' ? 'not_priced' : input.outcome }),
        outcome: input.outcome,
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: classifyTrackingError(input.error) }
          : {}),
      },
      input.ctx,
    );
  }

  trackWorkflowRunFinished(input: WorkflowRunFinished): void {
    const workId = toTrackingWorkId(input.workId);
    this.capture(
      'workflow_run_finished',
      {
        ...(workId ? { work_id: workId } : {}),
        ...(input.chatId ? { chat_id: input.chatId } : {}),
        ...(input.turnId ? { turn_id: input.turnId } : {}),
        caller: input.caller ?? 'ui',
        total_nodes: Math.max(0, Math.round(input.totalNodes)),
        ...(input.executedNodes !== undefined
          ? { executed_nodes: Math.max(0, Math.round(input.executedNodes)) }
          : {}),
        ...(input.succeededNodes !== undefined
          ? { succeeded_nodes: Math.max(0, Math.round(input.succeededNodes)) }
          : {}),
        ...(input.failedNodes !== undefined
          ? { failed_nodes: Math.max(0, Math.round(input.failedNodes)) }
          : {}),
        ...(input.cancelledNodes !== undefined
          ? { cancelled_nodes: Math.max(0, Math.round(input.cancelledNodes)) }
          : {}),
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        outcome: input.outcome,
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: classifyTrackingError(input.error) }
          : {}),
      },
      input.ctx,
    );
  }

  startExport(input: Pick<ExportFinished, 'workId' | 'exportKind' | 'caller' | 'ctx'>) {
    const exportId = randomUUID();
    const started = Date.now();
    this.capture('export_started', {
      export_id: exportId,
      work_id: toTrackingWorkId(input.workId),
      export_kind: input.exportKind,
      format: input.exportKind === 'video_stitch' ? 'mp4' : 'zip',
      caller: input.caller ?? 'ui',
    }, input.ctx);
    let finished = false;
    return (result: Pick<ExportFinished, 'outcome' | 'error' | 'clipCount' | 'hasSubtitles'>) => {
      if (finished) return;
      finished = true;
      this.trackExportFinished({ ...input, ...result, durationMs: Date.now() - started }, exportId);
    };
  }

  trackExportFinished(input: ExportFinished, exportId?: string): void {
    const workId = toTrackingWorkId(input.workId);
    this.capture(
      'export_finished',
      {
        export_id: exportId,
        ...(workId ? { work_id: workId } : {}),
        export_kind: input.exportKind,
        format: input.format ?? (input.exportKind === 'video_stitch' ? 'mp4' : 'zip'),
        caller: input.caller ?? 'ui',
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        outcome: input.outcome,
        ...(input.clipCount !== undefined ? { clip_count: input.clipCount } : {}),
        ...(input.hasSubtitles !== undefined ? { has_subtitles: input.hasSubtitles } : {}),
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: classifyTrackingError(input.error) }
          : {}),
      },
      input.ctx,
    );
  }

  trackTurnFinished(input: TurnFinished): void {
    const workId = toTrackingWorkId(input.workId);
    const modelId = normalizeTrackingModelId(input.modelId, input.billingRoute, input.modelProvider);
    this.capture(
      'turn_finished',
      {
        ...(workId ? { work_id: workId } : {}),
        ...(input.chatId ? { chat_id: input.chatId } : {}),
        ...(input.turnId ? { turn_id: input.turnId } : {}),
        execution_turn_id: input.executionTurnId ?? input.turnId,
        agent_id: input.agentId || 'opentv-native',
        ...(input.ttftMs !== undefined ? { ttft_ms: input.ttftMs } : {}),
        ...(input.mode ? { agent_mode: input.mode } : {}),
        ...(modelId ? { model_id: modelId } : {}),
        billing_route: input.billingRoute ?? 'unknown',
        ...(input.toolCallCount !== undefined
          ? { tool_call_count: Math.max(0, Math.round(input.toolCallCount)) }
          : {}),
        ...(input.toolFailureCount !== undefined
          ? { tool_failure_count: Math.max(0, Math.round(input.toolFailureCount)) }
          : {}),
        ...(input.attachmentCount !== undefined
          ? { attachment_count: Math.max(0, Math.round(input.attachmentCount)) }
          : {}),
        ...(input.isWorkModified !== undefined ? { is_work_modified: input.isWorkModified } : {}),
        ...(input.hadChoiceCard !== undefined ? { had_choice_card: input.hadChoiceCard } : {}),
        ...(input.hadApprovalCard !== undefined ? { had_approval_card: input.hadApprovalCard } : {}),
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        outcome: input.outcome,
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: classifyTrackingError(input.error) }
          : {}),
      },
      input.ctx,
    );
  }

  trackFeedbackSubmitted(input: {
    submissionId?: string;
    feedbackId: string;
    feedbackScene?: 'turn';
    action: 'rate' | 'update';
    rating: 'positive' | 'negative';
    reasonTags?: readonly unknown[];
    hasNote: boolean;
    workId?: string;
    chatId?: string;
    turnId?: string;
    ctx?: RequestTrackingContext;
  }): void {
    const workId = toTrackingWorkId(input.workId);
    const safeReasons = normalizeFeedbackReasons(input.reasonTags);
    this.capture(
      'feedback_submitted',
      {
        submission_id: parseTrackingUuid(input.submissionId) ?? randomUUID(),
        feedback_id: input.feedbackId,
        feedback_scene: input.feedbackScene ?? 'turn',
        action: input.action,
        rating: input.rating,
        ...(safeReasons.length > 0 ? { reason_tags: safeReasons } : {}),
        has_note: Boolean(input.hasNote),
        ...(workId ? { work_id: workId } : {}),
        ...(input.chatId ? { chat_id: input.chatId } : {}),
        ...(input.turnId ? { turn_id: input.turnId } : {}),
      },
      input.ctx,
    );
  }

  trackToolCallFinished(input: ToolCallFinished): void {
    this.capture(
      'tool_call_finished',
      {
        tool_name: input.toolName,
        client_app: input.clientApp ?? 'none',
        work_id: toTrackingWorkId(input.workId) ?? 'none',
        chat_id: input.chatId ?? 'none',
        turn_id: input.turnId ?? 'none',
        transport: input.transport,
        duration_ms: Math.max(0, Math.round(input.durationMs)),
        outcome: input.outcome,
        ...(input.outcome !== 'success' && input.error !== undefined
          ? { error_category: classifyTrackingError(input.error) }
          : {}),
      },
      {
        ...input.ctx,
        surface: input.ctx?.surface ?? 'external_mcp',
      },
    );
  }
}
