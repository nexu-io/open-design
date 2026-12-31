import { readLauncherHost } from "@open-design/launcher-proto";
import { access, readFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";

import { type AmrEndpointBinding, parseAmrEndpointBinding } from "@open-design/contracts";

import { SIDECAR_DEFAULTS, normalizeNamespace } from "@open-design/sidecar-proto";

// `electron` is loaded lazily so this module can also be imported from the
// headless entry, which runs in a plain Node process without the electron
// dependency on disk. Top-level `import { app } from "electron"` would crash
// headless at module-load with ERR_MODULE_NOT_FOUND.
async function loadElectronApp(): Promise<PackagedApp> {
  const electron = await import("electron");
  return electron.app;
}

/** The part of Electron's `app` that locates the config and the data root. */
export type PackagedApp = {
  getAppPath(): string;
  getPath(name: "userData"): string;
};

/** Electron's default `userData` on Linux, which holds the user's data root. */
export function resolveLinuxUserDataRoot(
  productName: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configHome = env.XDG_CONFIG_HOME || join(env.HOME || userInfo().homedir, ".config");
  return join(configHome, productName);
}

/** `loadElectronApp` for the app binary in Node mode, where `app` is missing. */
export async function loadLinuxNodeApp(): Promise<PackagedApp> {
  const appPath = join(process.resourcesPath, "app");
  const manifest = JSON.parse(await readFile(join(appPath, "package.json"), "utf8")) as {
    name: string;
    productName?: string;
  };
  return {
    getAppPath: () => appPath,
    getPath: () => resolveLinuxUserDataRoot(manifest.productName ?? manifest.name),
  };
}

/** The host's code resources may differ from its installed executable. */
function packagedResourcesPath(): string { return readLauncherHost()?.running.resourcesPath ?? process.resourcesPath; }

export const PACKAGED_CONFIG_PATH_ENV = "OD_PACKAGED_CONFIG_PATH";
export const PACKAGED_NAMESPACE_ENV = "OD_PACKAGED_NAMESPACE";
export const PACKAGED_NAMESPACE_BASE_ROOT_ENV = "OD_PACKAGED_NAMESPACE_BASE_ROOT";
export const PACKAGED_WEB_OUTPUT_MODE_OVERRIDE_ENV = "OD_PACKAGED_ALLOW_WEB_OUTPUT_MODE_OVERRIDE";
export const PACKAGED_WEB_STANDALONE_ROOT_ENV = "OD_WEB_STANDALONE_ROOT";
export const PACKAGED_WEB_OUTPUT_MODE_ENV = "OD_WEB_OUTPUT_MODE";

export type PackagedWebOutputMode = "server" | "standalone";
export type PackagedAmrProfile = "prod" | "test" | "local";
export type PackagedVelaWebUrls = Partial<Record<PackagedAmrProfile, string>>;

export type RawPackagedConfig = {
  amrProfile?: string;
  amrEndpointBinding?: AmrEndpointBinding;
  appVersion?: string;
  daemonCliEntryRelative?: string;
  daemonSidecarEntryRelative?: string;
  namespace?: string;
  namespaceBaseRoot?: string;
  nodeCommandRelative?: string;
  resourceRoot?: string;
  // Baked by tools/pack from OPEN_DESIGN_TELEMETRY_RELAY_URL and forwarded to
  // the daemon at runtime; Langfuse credentials never ship in packaged config.
  telemetryRelayUrl?: string;
  updateMetadataUrl?: string;
  // PostHog product-analytics ingest key, baked by tools/pack from
  // process.env.POSTHOG_KEY at packaging time. Forwarded to the daemon
  // sidecar's spawn env as POSTHOG_KEY. `phc_` keys are public ingest
  // tokens (write-only event capture); embedding them in the bundle is
  // the PostHog-recommended pattern. The integration short-circuits when
  // either this is absent or the user has declined Privacy → metrics.
  posthogKey?: string;
  posthogHost?: string;
  // Tracert site identifier and Collector endpoint, baked by tools/pack from
  // TRACERT_SPMA and TRACERT_ENDPOINT at packaging time and forwarded to the
  // daemon sidecar independently of PostHog. Absent in fork/local builds so
  // Tracert stays silently disabled with zero network traffic.
  tracertSpmA?: string;
  tracertEndpoint?: string;
  // Origin of the vela web console this build's AMR backend serves, baked by
  // tools/pack from OD_VELA_WEB_URL at packaging time. Forwarded to the daemon
  // spawn env as OD_VELA_WEB_URL, where it both gates the workspace-team
  // transports and supplies the workspace console links. Injected rather than
  // checked in because the non-prod AMR environments are internal deployments
  // and this repository is public; absent for prod and fork builds.
  velaWebUrl?: string;
  velaWebUrls?: Partial<Record<PackagedAmrProfile, string>>;
  webSidecarEntryRelative?: string;
  webStandaloneRoot?: string;
  webOutputMode?: string;
};

export type PackagedConfig = {
  amrProfile: PackagedAmrProfile | null;
  amrEndpointBinding?: AmrEndpointBinding;
  appVersion: string | null;
  daemonCliEntry: string | null;
  daemonSidecarEntry: string | null;
  namespace: string;
  namespaceBaseRoot: string;
  nodeCommand: string | null;
  resourceRoot: string;
  telemetryRelayUrl: string | null;
  updateMetadataUrl: string | null;
  posthogKey: string | null;
  posthogHost: string | null;
  tracertSpmA?: string | null;
  tracertEndpoint?: string | null;
  velaWebUrl: string | null;
  velaWebUrls?: PackagedVelaWebUrls;
  webSidecarEntry: string | null;
  webStandaloneRoot: string | null;
  webOutputMode: PackagedWebOutputMode;
};

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonIfExists(filePath: string): Promise<RawPackagedConfig | null> {
  if (!(await pathExists(filePath))) return null;
  return JSON.parse(await readFile(filePath, "utf8")) as RawPackagedConfig;
}

function resolveDefaultConfigPath(): string {
  return join(packagedResourcesPath(), "open-design-config.json");
}

async function readRawPackagedConfig(loadApp: () => Promise<PackagedApp>): Promise<RawPackagedConfig> {
  // A tools-pack cold start may still name the installed outer's config.
  // Hosted payload code must read its own version/resources, with only the
  // namespace root frozen by the host.
  const explicit = readLauncherHost()?.running.source === "payload" ? undefined : process.env[PACKAGED_CONFIG_PATH_ENV];
  if (explicit != null && explicit.length > 0) {
    const config = await readJsonIfExists(resolve(explicit));
    if (config == null) throw new Error(`packaged config not found at ${explicit}`);
    return config;
  }

  const electronApp = await loadApp();
  return (
    (await readJsonIfExists(resolveDefaultConfigPath())) ??
    (await readJsonIfExists(join(electronApp.getAppPath(), "open-design-config.json"))) ??
    {}
  );
}

function resolveOptionalPath(value: string | undefined): string | undefined {
  return value == null || value.length === 0 ? undefined : resolve(value);
}

export function resolvePackagedNamespaceBaseRoot(
  rawNamespaceBaseRoot: string | undefined,
  electronUserDataRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return resolveOptionalPath(env[PACKAGED_NAMESPACE_BASE_ROOT_ENV])
    ?? resolveOptionalPath(rawNamespaceBaseRoot)
    ?? join(electronUserDataRoot, "namespaces");
}

// Config DTOs use null for optional scalar values consumed by runtime options;
// optional paths use undefined so callers can distinguish "no path" from a resolved path string.
function cleanOptionalString(value: string | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function cleanVelaWebUrls(
  value: Partial<Record<PackagedAmrProfile, string>> | undefined,
): PackagedVelaWebUrls {
  const result: PackagedVelaWebUrls = {};
  for (const profile of ['prod', 'test', 'local'] as const) {
    const origin = cleanOptionalString(value?.[profile]);
    if (origin) result[profile] = origin.replace(/\/+$/, '');
  }
  return result;
}

function resolvePackagedWebOutputMode(value: string | undefined): PackagedWebOutputMode {
  if (value == null || value.length === 0) return "server";
  if (value === "server" || value === "standalone") return value;
  throw new Error(`unsupported packaged web output mode: ${value}`);
}

export function resolvePackagedAmrProfile(value: string | undefined): PackagedAmrProfile | null {
  const cleaned = cleanOptionalString(value);
  if (cleaned == null) return null;
  if (cleaned === "prod" || cleaned === "test" || cleaned === "local") {
    return cleaned;
  }
  throw new Error(`unsupported packaged AMR profile; expected prod, test, or local: ${value}`);
}

function isTruthyEnv(value: string | undefined): boolean {
  return value === "1" || value === "true" || value === "yes";
}

function resolvePackagedWebStandaloneRoot(
  webOutputMode: PackagedWebOutputMode,
  value: string | undefined,
): string | null {
  const configured = resolveOptionalPath(value);
  if (configured != null) return configured;
  if (webOutputMode !== "standalone") return null;
  return join(packagedResourcesPath(), "open-design-web-standalone");
}

async function resolvePackagedRelativeEntry(value: string | undefined): Promise<string | null> {
  const cleaned = cleanOptionalString(value);
  if (cleaned == null) return null;
  const entry = join(packagedResourcesPath(), cleaned);
  if (!(await pathExists(entry))) {
    throw new Error(`configured packaged entry not found at ${entry}`);
  }
  return entry;
}

export async function readPackagedConfig(
  loadApp: () => Promise<PackagedApp> = loadElectronApp,
): Promise<PackagedConfig> {
  const raw = await readRawPackagedConfig(loadApp);
  const amrEndpointBinding = parseAmrEndpointBinding(raw.amrEndpointBinding);
  const namespace = normalizeNamespace(
    process.env[PACKAGED_NAMESPACE_ENV] ?? raw.namespace ?? SIDECAR_DEFAULTS.namespace,
  );
  const electronApp = await loadApp();
  const namespaceBaseRoot = readLauncherHost()?.namespaceBaseRoot ?? resolvePackagedNamespaceBaseRoot(
    raw.namespaceBaseRoot,
    electronApp.getPath("userData"),
  );
  const resourceRoot = resolveOptionalPath(raw.resourceRoot) ?? join(packagedResourcesPath(), "open-design");
  const relativeNodeCommand =
    raw.nodeCommandRelative == null || raw.nodeCommandRelative.length === 0
      ? join("open-design", "bin", "node")
      : raw.nodeCommandRelative;
  const nodeCommandCandidate = join(packagedResourcesPath(), relativeNodeCommand);
  const nodeCommand = (await pathExists(nodeCommandCandidate)) ? nodeCommandCandidate : null;
  const allowWebOutputModeOverride = isTruthyEnv(process.env[PACKAGED_WEB_OUTPUT_MODE_OVERRIDE_ENV]);
  const webOutputMode = resolvePackagedWebOutputMode(
    allowWebOutputModeOverride
      ? process.env[PACKAGED_WEB_OUTPUT_MODE_ENV] ?? raw.webOutputMode
      : raw.webOutputMode,
  );
  const webStandaloneRoot = resolvePackagedWebStandaloneRoot(
    webOutputMode,
    allowWebOutputModeOverride
      ? process.env[PACKAGED_WEB_STANDALONE_ROOT_ENV] ?? raw.webStandaloneRoot
      : raw.webStandaloneRoot,
  );
  const daemonCliEntry = await resolvePackagedRelativeEntry(raw.daemonCliEntryRelative);
  const daemonSidecarEntry = await resolvePackagedRelativeEntry(raw.daemonSidecarEntryRelative);
  const webSidecarEntry = await resolvePackagedRelativeEntry(raw.webSidecarEntryRelative);

  return {
    amrEndpointBinding,
    amrProfile: amrEndpointBinding?.profile ?? resolvePackagedAmrProfile(raw.amrProfile),
    appVersion: cleanOptionalString(raw.appVersion),
    daemonCliEntry,
    daemonSidecarEntry,
    namespace,
    namespaceBaseRoot,
    nodeCommand,
    resourceRoot,
    telemetryRelayUrl: cleanOptionalString(raw.telemetryRelayUrl),
    updateMetadataUrl: cleanOptionalString(raw.updateMetadataUrl),
    posthogKey: cleanOptionalString(raw.posthogKey),
    posthogHost: cleanOptionalString(raw.posthogHost),
    tracertSpmA: cleanOptionalString(raw.tracertSpmA),
    tracertEndpoint: cleanOptionalString(raw.tracertEndpoint),
    velaWebUrl: amrEndpointBinding?.webUrl ?? cleanOptionalString(raw.velaWebUrl),
    velaWebUrls: {
      ...cleanVelaWebUrls(raw.velaWebUrls),
      ...(amrEndpointBinding ? { [amrEndpointBinding.profile]: amrEndpointBinding.webUrl } : {}),
    },
    webSidecarEntry,
    webStandaloneRoot,
    webOutputMode,
  };
}
