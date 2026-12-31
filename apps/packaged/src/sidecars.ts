import { type AmrEndpointBinding, parseAmrEndpointBinding } from "@open-design/contracts";
import type { UpdateLifecycleObservation } from "@open-design/desktop/main";
import { randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { access, appendFile, mkdir, open, rename, type FileHandle } from "node:fs/promises";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  APP_KEYS,
  OPEN_DESIGN_SIDECAR_CONTRACT,
  SIDECAR_ENV,
  SIDECAR_MESSAGES,
  SIDECAR_MODES,
  type AppKey,
  type DaemonStatusSnapshot,
  type RegisterWebUrlResult,
  type WebStatusSnapshot,
} from "@open-design/sidecar-proto";
import {
  getSidecarStatus,
  invokeSidecar,
  spawnSidecar,
  stopSidecar,
  type SpawnedSidecar,
  type SidecarStamp,
  type SidecarRuntimeContext,
} from "@open-design/sidecar";
import {
  mergeProxyAwareEnv,
  resolveSystemProxyEnv,
  wellKnownUserToolchainBins,
} from "@open-design/platform";
import { releaseChannelFromNamespace, releaseChannelFromVersion } from "@open-design/release";

import type { PackagedWebOutputMode } from "./config.js";
import type { PackagedNamespacePaths } from "./paths.js";
import {
  prewarmPackagedFiles,
  resolveDaemonPrewarmTargets,
  resolveWebPrewarmTargets,
} from "./prewarm.js";
import { reportDaemonExit } from "./startup-telemetry.js";
import { resolvePackagedShareViewerEnv } from "./share-viewer.js";
import { workspaceTeamTransportEnv } from "./workspace-team.js";

const require = createRequire(import.meta.url);
const PACKAGED_CHILD_ENV_ALLOWLIST = [
  "CODEX_HOME",
  "HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "LANG",
  "LC_ALL",
  "LOGNAME",
  "ALL_PROXY",
  "NODE_USE_ENV_PROXY",
  "NO_PROXY",
  "TMPDIR",
  "USER",
  "VP_HOME",
  "all_proxy",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "OD_ALLOWED_INTERNAL_HOSTS",
  "OD_JSON_IPC_TRACE",
  "OD_TELEMETRY_ENV",
  "TRACERT_ENABLED",
  "TRACERT_ENVIRONMENT",
] as const;

// The daemon owns the historical-outer compatibility handoff. Preserve the
// updater controls it needs to launch the replacement payload desktop with the
// same feed/test policy as the outer process, without broadening the packaged
// child environment allowlist.
const PACKAGED_DESKTOP_HANDOFF_ENV_KEYS = [
  "OD_UPDATE_ARCH",
  "OD_UPDATE_AUTO_CHECK",
  "OD_UPDATE_AUTO_DOWNLOAD",
  "OD_UPDATE_AUTO_OPEN",
  "OD_UPDATE_CHANNEL",
  "OD_UPDATE_CHECK_BACKOFF_INITIAL_MS",
  "OD_UPDATE_CHECK_BACKOFF_MAX_MS",
  "OD_UPDATE_CHECK_INITIAL_DELAY_MS",
  "OD_UPDATE_CHECK_INTERVAL_MS",
  "OD_UPDATE_CURRENT_VERSION",
  "OD_UPDATE_DOWNLOAD_ROOT",
  "OD_UPDATE_ENABLED",
  "OD_UPDATE_INSTALLED_VERSION",
  "OD_UPDATE_METADATA_URL",
  "OD_UPDATE_MODE",
  "OD_UPDATE_OPEN_DRY_RUN",
  "OD_UPDATE_PLATFORM",
] as const;

function shouldForwardPackagedChildEnv(key: string, includeProviderSecrets = false): boolean {
  return (
    PACKAGED_CHILD_ENV_ALLOWLIST.includes(
      key as (typeof PACKAGED_CHILD_ENV_ALLOWLIST)[number],
    ) ||
    (includeProviderSecrets && (key.endsWith("_API_KEY") || key.endsWith("_TOKEN")))
  );
}

export type PackagedSidecarHandle = {
  close(observe?: (event: UpdateLifecycleObservation) => Promise<void>): Promise<void>;
  /**
   * URL of the web sidecar that is live *right now*. `web` below is the
   * first-boot snapshot and goes stale as soon as the sidecar is
   * respawned on a fresh ephemeral port, so anything that dials the
   * sidecar per request must read this instead.
   */
  currentWebUrl(): string;
  daemon: DaemonStatusSnapshot;
  web: WebStatusSnapshot;
};

type ManagedSidecarChild = {
  app: AppKey;
  child: ChildProcess;
  generation: SpawnedSidecar;
  logHandle: FileHandle;
  logPath: string;
  stamp: SidecarStamp;
  daemonExitObserver?: ReturnType<typeof observeDaemonExit>;
};

type PackagedDaemonManagedPathEnv = {
  OD_DATA_DIR: string;
  OD_RESOURCE_ROOT: string;
  /**
   * Channel-root path. Lives one level above the namespaces directory so
   * the daemon can persist installationId (and any future fields that
   * must outlive a namespace-scoped data-dir reset) outside the
   * `<namespace>/data/` subtree.
   *
   * Required so PostHog person identity survives a reinstall of the same
   * channel even when the baked namespace token changes or per-namespace
   * data is cleared. See `apps/daemon/src/installation.ts`.
   */
  OD_INSTALLATION_DIR: string;
};

function resolveSidecarEntry(packageName: string, exportName: string): string {
  return require.resolve(`${packageName}/${exportName}`);
}

function logPathFor(paths: PackagedNamespacePaths, app: AppKey): string {
  return join(paths.logsRoot, app, "latest.log");
}

async function appendSidecarLifecycleLog(logPath: string, message: string): Promise<void> {
  await mkdir(dirname(logPath), { recursive: true });
  await appendFile(logPath, `${message}\n`, "utf8").catch(() => undefined);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function resolvePackagedElectronNodeCommand(
  execPath = process.execPath,
  platform = process.platform,
): Promise<string> {
  if (platform !== "darwin") return execPath;

  const executableName = execPath.split("/").pop();
  if (executableName == null || executableName.length === 0) return execPath;

  const marker = "/Contents/MacOS/";
  const markerIndex = execPath.lastIndexOf(marker);
  if (markerIndex === -1) return execPath;

  const appPath = execPath.slice(0, markerIndex);
  const helperName = `${executableName} Helper`;
  const helperPath = join(
    appPath,
    "Contents",
    "Frameworks",
    `${helperName}.app`,
    "Contents",
    "MacOS",
    helperName,
  );

  return (await pathExists(helperPath)) ? helperPath : execPath;
}

/**
 * Open a sidecar's latest.log for a fresh session, preserving the prior
 * session's log as previous.log.
 *
 * INVARIANT: starting a new session must not destroy the previous session's
 * log. latest.log is opened with mode "w" (each session's log starts clean),
 * which used to erase the one log that matters after an incident-triggered
 * relaunch — support bundles then held only the ~70 lines written since the
 * restart while the incident-time daemon log was gone. Rotating the prior
 * file aside keeps exactly ONE previous session (rename overwrites the older
 * previous.log), so retention stays bounded while the diagnostics export
 * (apps/daemon/src/diagnostics-export.ts) can bundle the pre-restart window.
 *
 * Rotation is best-effort: ENOENT on first launch is the normal case, and an
 * exotic filesystem refusal must never block sidecar startup. Best-effort must
 * not degrade INTO the data loss it prevents, though, so a failed rotation
 * falls back to appending: a merged two-session log is recoverable, an erased
 * one is not. Persistent rotation failure therefore trades bounded growth for
 * retention, and the diagnostics export reads a bounded tail either way.
 *
 * Exported for tests; production callers go through the spawn path.
 */
export async function openLog(path: string): Promise<FileHandle> {
  await mkdir(dirname(path), { recursive: true });
  const priorLogIsSafeToDiscard = await rotatePriorLogAside(path);
  return await open(path, priorLogIsSafeToDiscard ? "w" : "a");
}

/**
 * Move a prior session's log aside, reporting whether the caller may safely
 * truncate the path.
 *
 * Truncating is only safe once the prior session's bytes live somewhere else:
 * moved to previous.log, or never written at all (ENOENT on first launch). Any
 * other rename failure — a Windows share-lock on previous.log, a read-only or
 * exotic filesystem — leaves the prior log at `path`, where "w" would destroy
 * exactly the incident-time log this rotation exists to preserve.
 */
async function rotatePriorLogAside(path: string): Promise<boolean> {
  try {
    await rename(path, join(dirname(path), "previous.log"));
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

const DAEMON_STATUS_TIMEOUT_MS = 35_000;
// Windows first launches routinely blow past the 35s POSIX budget: Defender
// real-time scanning of the freshly-written packaged binaries inflates the
// daemon cold start (native better-sqlite3 load + first SQLite open/migrate +
// status-pipe bind) well past 35s. PostHog on the packaged_runtime_failed
// status-timeout bucket showed ~90% of affected devices DID open the app on a
// later launch — the daemon was merely slow, not dead — so a wider win32 budget
// lets that first launch succeed instead of failing to a recovery screen and
// forcing a manual relaunch.
const WIN32_STATUS_TIMEOUT_MS = 90_000;
// Linux AppImage launches remount a fresh FUSE squashfs every time, so the
// VFS page cache for the packaged payload is cold on EVERY launch — the
// daemon demand-pages its 124 MB bundled node binary through FUSE while the
// Electron main process faults through the same mount, and the 35s POSIX
// baseline is unreachable on mid-range hardware (issue #5835). The prewarm
// pass in startPackagedSidecars cuts the usual case to a few seconds; this
// widened budget is the safety net for slow devices, mirroring the win32
// rationale above (same "slow, not dead" failure class as #5515).
const LINUX_STATUS_TIMEOUT_MS = 90_000;
// Packaged 0.18.1 macOS cold starts on Apple Silicon can exceed the 35s
// baseline: the daemon sidecar needs extra time to finish initialization
// before the desktop's status timeout fires. Widening the darwin budget
// to 90s matches the win32/linux safety net for "slow, not dead" first
// launches and prevents the timeout cascade that leaves the desktop on a
// stale web URL (issue #6637).
const DARWIN_STATUS_TIMEOUT_MS = 90_000;
const DAEMON_MIGRATION_STATUS_TIMEOUT_MS = 30 * 60 * 1000;

// Poll cadence for waitForStatus: start tight so a fast daemon is detected
// promptly, then back off geometrically (capped) so a not-yet-bound pipe is not
// hammered with connect attempts that add CPU/AV contention to an already-slow
// cold start.
const STATUS_POLL_INITIAL_MS = 150;
const STATUS_POLL_MAX_MS = 1500;

// Directory name (under the namespace cache root) that holds each sidecar
// child's V8 compile cache. Kept per-app because the daemon and web children
// are separate Node processes with disjoint module graphs, so sharing one
// directory would let them evict each other's entries.
const NODE_COMPILE_CACHE_DIRNAME = "node-compile-cache";

// Baseline status wait budget by platform, before the daemon-only legacy
// migration override. win32 gets the wider AV-scan headroom, linux gets the
// same headroom for AppImage FUSE cold starts; darwin gets the same headroom
// for packaged 0.18.1+ cold starts on Apple Silicon; every other OS keeps the
// 35s baseline.
function baseStatusTimeoutMs(platform: NodeJS.Platform = process.platform): number {
  if (platform === "win32") return WIN32_STATUS_TIMEOUT_MS;
  if (platform === "linux") return LINUX_STATUS_TIMEOUT_MS;
  if (platform === "darwin") return DARWIN_STATUS_TIMEOUT_MS;
  return DAEMON_STATUS_TIMEOUT_MS;
}

/**
 * Daemon status wait budget. The platform baseline (35s, or 90s on win32 for
 * AV-scan headroom, on linux for AppImage FUSE cold starts, and on darwin for
 * packaged 0.18.1+ Apple Silicon cold starts) is fine for normal cold boots,
 * but the OD_LEGACY_DATA_DIR
 * one-shot recovery flow can synch-copy a multi-GB legacy `.od/` payload before
 * SQLite even opens, and killing the child mid-migration can leave dataDir
 * half-promoted. When the env var is set, use a 30-minute budget so the parent
 * will not tear the daemon down before the migration can complete.
 *
 * @see apps/daemon/src/legacy-data-migrator.ts
 * @see https://github.com/nexu-io/open-design/issues/710
 */
export type RestartPolicy = { allow(nowMs: number): boolean };

/**
 * Sliding-window cap on sidecar respawns.
 *
 * A sidecar that dies once should come back; a sidecar that crashes
 * during boot must not respawn forever, because each attempt spends a
 * full Next.js boot and would pin a core indefinitely.
 *
 * ponytail: a plain array of timestamps pruned by filter — the window
 * holds single digits of entries, so a ring buffer would be more code
 * for no measurable gain.
 */
export function createRestartPolicy(
  options: { maxRestarts?: number; windowMs?: number } = {},
): RestartPolicy {
  const maxRestarts = options.maxRestarts ?? 5;
  const windowMs = options.windowMs ?? 60_000;
  let attempts: number[] = [];
  return {
    allow(nowMs: number): boolean {
      attempts = attempts.filter((at) => nowMs - at < windowMs);
      if (attempts.length >= maxRestarts) return false;
      attempts.push(nowMs);
      return true;
    },
  };
}

/**
 * Owns the packaged web sidecar across initial boot, bounded crash recovery,
 * and shutdown. Dependencies are injected so lifecycle races can be exercised
 * deterministically without spawning real Electron children in unit tests.
 */
export function createWebSidecarSupervisor<
  TChild,
  TStatus extends { url: string | null },
>(options: {
  closeChild: (child: TChild) => Promise<void>;
  hasExited: (child: TChild) => boolean;
  now?: () => number;
  onExit: (child: TChild, listener: () => void) => void;
  policy?: RestartPolicy;
  registerUrl: (url: string) => Promise<void>;
  spawn: () => Promise<TChild>;
  waitUntilReady: (child: TChild) => Promise<TStatus>;
}): {
  close(): Promise<void>;
  currentUrl(): string;
  start(): Promise<TStatus>;
} {
  const policy = options.policy ?? createRestartPolicy();
  const now = options.now ?? Date.now;
  const children = new Set<TChild>();
  const closedChildren = new Set<TChild>();
  let closing = false;
  let closeTask: Promise<void> | null = null;
  let currentUrl = "";
  let pendingExitedChild: TChild | null = null;
  let restartTask: Promise<void> | null = null;

  const closeChildOnce = async (child: TChild): Promise<void> => {
    if (closedChildren.has(child)) return;
    closedChildren.add(child);
    children.delete(child);
    await options.closeChild(child);
  };

  const spawnAndPromote = async (): Promise<TStatus> => {
    const child = await options.spawn();
    children.add(child);
    let promoted = false;
    let exited = options.hasExited(child);

    // Install supervision before readiness. A replacement that exits during
    // boot is retried by restartUntilReady below; a promoted child schedules a
    // fresh restart cycle when it later exits.
    options.onExit(child, () => {
      exited = true;
      if (promoted && !closing) scheduleRestart(child);
    });

    try {
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      const status = await options.waitUntilReady(child);
      if (status.url == null) throw new Error("web did not report a URL");
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      if (exited || options.hasExited(child)) {
        throw new Error("web exited before its ready status could be promoted");
      }

      await options.registerUrl(status.url);
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      if (exited || options.hasExited(child)) {
        throw new Error("web exited while its ready status was being registered");
      }

      // These assignments are synchronous: once promoted is true, any later
      // exit event schedules another restart instead of being mistaken for a
      // boot failure owned by the current restart loop.
      promoted = true;
      currentUrl = status.url;
      return status;
    } catch (error) {
      await closeChildOnce(child).catch(() => undefined);
      throw error;
    }
  };

  const restartUntilReady = async (): Promise<void> => {
    while (!closing) {
      if (!policy.allow(now())) {
        console.error("packaged web sidecar restart budget exhausted; not respawning");
        return;
      }
      try {
        await spawnAndPromote();
        return;
      } catch (error: unknown) {
        if (closing) return;
        console.error("failed to restart packaged web sidecar", error);
      }
    }
  };

  function scheduleRestart(exitedChild: TChild): void {
    pendingExitedChild = exitedChild;
    if (restartTask != null || closing) return;

    const task = (async () => {
      while (!closing && pendingExitedChild != null) {
        const childToClose = pendingExitedChild;
        pendingExitedChild = null;
        await closeChildOnce(childToClose).catch((error: unknown) => {
          console.error("failed to close exited packaged web sidecar", error);
        });
        await restartUntilReady();
      }
    })();
    restartTask = task;
    void task
      .finally(() => {
        if (restartTask === task) restartTask = null;
        if (!closing && pendingExitedChild != null) scheduleRestart(pendingExitedChild);
      })
      .catch((error: unknown) => {
        console.error("packaged web sidecar supervisor failed", error);
      });
  }

  return {
    async close(): Promise<void> {
      if (closeTask != null) return await closeTask;
      closing = true;
      pendingExitedChild = null;
      closeTask = (async () => {
        // Close children already known to the supervisor first. Then await an
        // in-flight deferred spawn: spawnAndPromote re-checks closing as soon as
        // it resolves and closes that late child before returning. The final
        // pass covers a child added between the first snapshot and the await.
        for (const child of [...children].reverse()) {
          await closeChildOnce(child).catch(() => undefined);
        }
        await restartTask?.catch(() => undefined);
        for (const child of [...children].reverse()) {
          await closeChildOnce(child).catch(() => undefined);
        }
      })();
      return await closeTask;
    },
    currentUrl: () => currentUrl,
    start: spawnAndPromote,
  };
}

export function resolveDaemonStatusTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): number {
  const raw = env.OD_LEGACY_DATA_DIR;
  if (raw != null && raw.length > 0) return DAEMON_MIGRATION_STATUS_TIMEOUT_MS;
  return baseStatusTimeoutMs(platform);
}

/**
 * Waits for the sidecar to report a ready status over IPC.
 *
 * When `watch` is provided, the polling loop also races the spawned
 * child's `exit` event so a daemon that throws at startup (e.g. the
 * #710 migrator's LegacyMigrationError on invalid OD_LEGACY_DATA_DIR,
 * existing target payload, symlink in payload, or marker write
 * failure) surfaces immediately instead of leaving the packaged app
 * waiting the full DAEMON_MIGRATION_STATUS_TIMEOUT_MS for a process
 * that already exited. The error message includes the daemon log path
 * so the user can read the actual failure reason.
 */
export async function waitForStatus<T>(
  probe: { label: string; read(timeoutMs: number): Promise<T> },
  isReady: (status: T) => boolean,
  timeoutMs = DAEMON_STATUS_TIMEOUT_MS,
  watch: { child: { exitCode: number | null; pid?: number; signalCode: NodeJS.Signals | null; once: (event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void) => void; off: (event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void) => void }; logPath: string } | null = null,
): Promise<T> {
  const startedAt = Date.now();
  let lastError: unknown;
  let pollDelayMs = STATUS_POLL_INITIAL_MS;
  let childExited: { code: number | null; signal: NodeJS.Signals | null } | null = null;

  // Cover the race between spawn-resolved and now: if the child has
  // already exited by the time we got here, the 'exit' event is gone,
  // so seed childExited from the synchronous status fields.
  if (watch != null && watch.child.exitCode !== null) {
    childExited = { code: watch.child.exitCode, signal: watch.child.signalCode };
  }

  const onChildExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    childExited = { code, signal };
  };
  watch?.child.once('exit', onChildExit);

  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (childExited !== null) {
        throw new Error(
          `daemon exited before reporting status (code=${childExited.code}, signal=${childExited.signal ?? 'none'}); see ${watch?.logPath ?? '<no log path>'} for details`,
        );
      }
      try {
        const status = await probe.read(800);
        if (isReady(status)) return status;
      } catch (error) {
        lastError = error;
      }
      // Keep timeoutMs a hard-ish upper bound: never sleep past the deadline, so
      // the widened win32 budget can't be overshot by a full backoff interval on
      // a slow/dead sidecar. The in-flight client request timeout is the only
      // residual overshoot; the while-condition re-checks the deadline next tick.
      const remaining = timeoutMs - (Date.now() - startedAt);
      if (remaining <= 0) break;
      await sleep(Math.min(pollDelayMs, remaining));
      pollDelayMs = Math.min(pollDelayMs * 2, STATUS_POLL_MAX_MS);
    }

    throw new Error(
      `timed out waiting for ${probe.label} sidecar status${
        lastError instanceof Error ? ` (${lastError.message})` : ""
      }`,
    );
  } finally {
    watch?.child.off('exit', onChildExit);
  }
}

export async function retireExistingSidecar(
  stamp: SidecarStamp,
  logPath: string,
  deps: {
    stop?: typeof stopSidecar;
  } = {},
): Promise<void> {
  await appendSidecarLifecycleLog(
    logPath,
    `[open-design packaged] retiring prior ${stamp.app} generation before launch`,
  );
  try {
    const stopped = await (deps.stop ?? stopSidecar)(stamp, { termGraceMs: 2_500 });
    if (stopped.remainingPids.length > 0) {
      throw new Error(`generation remains: ${stopped.remainingPids.join(", ")}`);
    }
  } catch (error) {
    await appendSidecarLifecycleLog(
      logPath,
      `[open-design packaged] existing sidecar shutdown failed app=${stamp.app} error=${error instanceof Error ? error.message : String(error)}`,
    );
    throw error;
  }
}

function extractPort(url: string): string {
  const parsed = new URL(url);
  return parsed.port || (parsed.protocol === "https:" ? "443" : "80");
}

// Hardcoded POSIX system bins the packaged daemon must always be able to
// reach even when the inherited PATH from launchd / a desktop launcher is
// stripped down to nothing. The user-toolchain portion of the search list
// (Homebrew, npm globals, nvm/fnm/mise, cargo, ...) lives in
// @open-design/platform's wellKnownUserToolchainBins so the daemon
// resolver and this PATH builder cannot drift again. See issue #442.
const PACKAGED_POSIX_SYSTEM_BINS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] as const;

export function resolvePackagedPathEnv(basePath = process.env.PATH ?? ""): string {
  const candidates = [
    ...basePath.split(delimiter),
    ...wellKnownUserToolchainBins(),
    ...PACKAGED_POSIX_SYSTEM_BINS,
  ];
  return [...new Set(candidates.filter((entry) => entry.length > 0))].join(delimiter);
}

export function resolvePackagedChildBaseEnv(
  env: NodeJS.ProcessEnv = process.env,
  includeProviderSecrets = false,
  systemProxyEnv: NodeJS.ProcessEnv = resolveSystemProxyEnv(),
  includeSystemProxyEnv = true,
): NodeJS.ProcessEnv {
  const forwardedEnv: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value != null && value.length > 0 && shouldForwardPackagedChildEnv(key, includeProviderSecrets)) {
      forwardedEnv[key] = value;
    }
  }
  return includeSystemProxyEnv
    ? mergeProxyAwareEnv(process.platform, systemProxyEnv, forwardedEnv)
    : mergeProxyAwareEnv(process.platform, forwardedEnv);
}

/**
 * Point a sidecar child at a persistent V8 compile cache.
 *
 * Both children run large esbuild-prebundled ESM graphs, and Node re-parses and
 * re-compiles that graph on every launch. `NODE_COMPILE_CACHE` lets the child
 * reuse the previous run's compilation output, so the win compounds across
 * launches and is paid once per app version.
 *
 * The directory lives under the namespace `cacheRoot` (already created by the
 * launch path) rather than a cwd-relative or Electron `userData` path, keeping
 * it namespace-scoped and port-independent per the packaged path contract.
 * It is per-app so the daemon and web graphs cannot evict each other.
 *
 * An explicit inherited `NODE_COMPILE_CACHE` wins: it is forwarded into the
 * child env verbatim, so an operator or a local run can redirect or disable the
 * cache without patching code. Forwarding is required rather than passive
 * inheritance because packaged children do not receive the outer environment —
 * `resolvePackagedChildBaseEnv` forwards an allowlist only, and the `childEnv`
 * spread below is the child's entire environment.
 *
 * Node keys the cache by its own version and the source file contents, so a
 * runtime upgrade, an app update, or an edited bundle all miss automatically
 * instead of serving stale compilations.
 */
export function resolveNodeCompileCacheEnv(
  paths: Pick<PackagedNamespacePaths, "cacheRoot">,
  app: string,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const inherited = env.NODE_COMPILE_CACHE;
  const disableSwitch = env.NODE_DISABLE_COMPILE_CACHE;
  if (inherited != null && inherited.length > 0) {
    return disableSwitch != null && disableSwitch.length > 0
      ? { NODE_COMPILE_CACHE: inherited, NODE_DISABLE_COMPILE_CACHE: disableSwitch }
      : { NODE_COMPILE_CACHE: inherited };
  }
  // An explicit operator disable opts the child out of our cache entirely, so
  // no directory is provisioned for it and spawning creates nothing.
  if (disableSwitch != null && disableSwitch.length > 0) {
    return { NODE_DISABLE_COMPILE_CACHE: disableSwitch };
  }
  return { NODE_COMPILE_CACHE: join(paths.cacheRoot, NODE_COMPILE_CACHE_DIRNAME, app) };
}

function createPackagedDaemonManagedPathEnv(
  paths: PackagedNamespacePaths,
): PackagedDaemonManagedPathEnv {
  return {
    OD_DATA_DIR: paths.dataRoot,
    OD_RESOURCE_ROOT: paths.resourceRoot,
    OD_INSTALLATION_DIR: paths.installationRoot,
  };
}

export type PackagedDaemonSpawnEnvOptions = {
  launchContext?: { app_session_id: string; launch_attempt_id: string } | undefined;
  appVersion: string | null;
  amrProfile?: string | null;
  amrEndpointBinding?: AmrEndpointBinding;
  daemonCliEntry: string | null;
  desktopHandoffEnv?: NodeJS.ProcessEnv;
  mcpBootstrapArgs?: readonly string[];
  mcpBootstrapCommand?: string | null;
  nodeCommand?: string | null;
  /**
   * PR #974 round-5 (lefarcen P2): only pin the daemon's import-folder
   * gate ON when the desktop runtime is actually being started in the
   * same packaged process group. Headless packaged deployments
   * (`tools-pack linux start --headless`) have no `shell.openPath`
   * surface, so leaving the gate dormant avoids the impossible-auth
   * state where the daemon waits forever for a registration that the
   * headless runtime can never deliver.
   */
  requireDesktopAuth: boolean;
  legacyDataDir?: string | null;
  telemetryRelayUrl?: string | null;
  posthogKey?: string | null;
  posthogHost?: string | null;
  tracertSpmA?: string | null;
  tracertEndpoint?: string | null;
  /**
   * Vela web console origin baked into the bundle at packaging time. Half of
   * the workspace-team gate — see {@link workspaceTeamTransportEnv}.
   */
  velaWebUrl?: string | null;
  velaWebUrls?: Record<string, string>;
  /**
   * Launch environment whose explicit `OD_SHARE_VIEWER_URL(S)` debug override
   * is forwarded (there is no channel default: AMR reports the share address).
   * The child env allowlist would otherwise drop them.
   */
  shareViewerLaunchEnv?: NodeJS.ProcessEnv;
};

/**
 * Pure helper: assemble the daemon spawn env for a packaged sidecar.
 * Extracted from `startPackagedSidecars` so vitest can pin both
 * branches of `requireDesktopAuth` without spinning up a real child
 * process.
 */
export function buildPackagedDaemonSpawnEnv(
  paths: PackagedNamespacePaths,
  options: PackagedDaemonSpawnEnvOptions,
): NodeJS.ProcessEnv {
  const binding = parseAmrEndpointBinding(options.amrEndpointBinding);
  const amrProfile = binding?.profile ?? options.amrProfile;
  const velaWebUrl = binding?.webUrl ?? options.velaWebUrl;
  const velaWebUrls = {
    ...options.velaWebUrls,
    ...(binding ? { [binding.profile]: binding.webUrl } : {}),
  };
  return {
    [SIDECAR_ENV.DAEMON_PORT]: "0",
    ...(options.daemonCliEntry == null ? {} : { [SIDECAR_ENV.DAEMON_CLI_PATH]: options.daemonCliEntry }),
    // PR #974 round-4 P1 + round-5 P2: pinned ON when a desktop is
    // being started, OFF for headless. The daemon-side flag refuses
    // tokenless imports even before the desktop main process has
    // finished registering, closing the daemon-restart-mid-session
    // bypass that a runtime-only handshake left open. Headless skips
    // it because there is no privileged shell.openPath surface and
    // no client to register a secret.
    ...(options.requireDesktopAuth ? { OD_REQUIRE_DESKTOP_AUTH: "1" } : {}),
    // Packaged daemon managed paths are deliberately delivered through
    // the sidecar launch environment. The daemon may keep its own default
    // fallback, but packaged runtime must not rely on path inference from
    // Electron userData, bundle names, or ports.
    ...createPackagedDaemonManagedPathEnv(paths),
    ...(options.launchContext ? { OD_APP_SESSION_ID: options.launchContext.app_session_id, OD_LAUNCH_ATTEMPT_ID: options.launchContext.launch_attempt_id } : {}),
    ...(options.nodeCommand == null || options.nodeCommand.length === 0
      ? {}
      : { OD_NODE_BIN: options.nodeCommand }),
    ...(amrProfile == null || amrProfile.length === 0
      ? {}
      : { OPEN_DESIGN_AMR_PROFILE: amrProfile }),
    ...(binding ? {
      OPEN_DESIGN_AMR_ENDPOINT_BINDING: JSON.stringify(binding),
      VELA_PROFILE: binding.profile,
      VELA_API_URL: binding.apiUrl,
      VELA_LINK_URL: binding.linkUrl,
    } : {}),
    ...workspaceTeamTransportEnv(amrProfile, velaWebUrl),
    ...(Object.keys(velaWebUrls).length === 0
      ? {}
      : { OD_VELA_WEB_URLS: JSON.stringify(velaWebUrls) }),
    ...resolvePackagedShareViewerEnv(options.shareViewerLaunchEnv ?? {}),
    ...(options.appVersion == null ? {} : { OD_APP_VERSION: options.appVersion }),
    ...(options.mcpBootstrapCommand == null
      || options.mcpBootstrapCommand.length === 0
      ? {}
      : { OD_MCP_BOOTSTRAP_COMMAND: options.mcpBootstrapCommand }),
    ...(options.mcpBootstrapArgs == null
      ? {}
      : { OD_MCP_BOOTSTRAP_ARGS: JSON.stringify(options.mcpBootstrapArgs) }),
    ...pickPackagedDesktopHandoffEnv(options.desktopHandoffEnv ?? {}),
    ...(options.telemetryRelayUrl == null || options.telemetryRelayUrl.length === 0
      ? {}
      : { OPEN_DESIGN_TELEMETRY_RELAY_URL: options.telemetryRelayUrl }),
    // OD_LEGACY_DATA_DIR is the one-shot recovery handle for users
    // upgrading from 0.3.x .od/ layouts. The daemon's startup
    // migrator (legacy-data-migrator.ts) reads it; the env-allowlist
    // for packaged children would otherwise drop it. Forward only
    // when set so we do not invent an empty string and trigger the
    // daemon's "env set but path invalid" error path.
    ...(options.legacyDataDir == null || options.legacyDataDir.length === 0
      ? {}
      : { OD_LEGACY_DATA_DIR: options.legacyDataDir }),
    // PostHog analytics ingest key, baked into the bundle at packaging time
    // by tools/pack. Daemon reads this as POSTHOG_KEY at startup. Absent
    // for fork builds without the CI secret — the daemon's analytics
    // module no-ops cleanly in that case, and /api/analytics/config
    // returns enabled=false regardless of user consent.
    ...(options.posthogKey == null || options.posthogKey.length === 0
      ? {}
      : { POSTHOG_KEY: options.posthogKey }),
    ...(options.posthogHost == null || options.posthogHost.length === 0
      ? {}
      : { POSTHOG_HOST: options.posthogHost }),
    ...(options.tracertSpmA == null || options.tracertSpmA.length === 0
      ? {}
      : { TRACERT_SPMA: options.tracertSpmA }),
    ...(options.tracertEndpoint == null || options.tracertEndpoint.length === 0
      ? {}
      : { TRACERT_ENDPOINT: options.tracertEndpoint }),
  };
}

function pickPackagedDesktopHandoffEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const selected: NodeJS.ProcessEnv = {};
  for (const key of PACKAGED_DESKTOP_HANDOFF_ENV_KEYS) {
    const value = env[key];
    if (value != null && value.length > 0) selected[key] = value;
  }
  return selected;
}

export function packagedChildStamp(
  app: AppKey,
  channel: string,
  runtime: SidecarRuntimeContext<SidecarStamp>,
): SidecarStamp {
  return {
    app,
    channel,
    mode: runtime.mode,
    namespace: runtime.namespace,
    source: runtime.source,
  };
}

async function spawnSidecarChild(options: {
  app: AppKey;
  channel: string;
  electronNodeCommand: string | null;
  entryPath: string;
  env: NodeJS.ProcessEnv;
  nodeCommand: string | null;
  paths: PackagedNamespacePaths;
  runtime: SidecarRuntimeContext<SidecarStamp>;
}): Promise<ManagedSidecarChild> {
  const stamp = packagedChildStamp(options.app, options.channel, options.runtime);
  const logPath = logPathFor(options.paths, options.app);
  const logHandle = await openLog(logPath);
  await retireExistingSidecar(stamp, logPath);
  const compileCacheEnv = resolveNodeCompileCacheEnv(options.paths, options.app);
  if (compileCacheEnv.NODE_COMPILE_CACHE != null) {
    // Node creates the cache directory on demand, but doing it here keeps the
    // first launch from paying a directory-creation race inside the child's
    // startup path, where it would land on the critical boot sequence.
    await mkdir(compileCacheEnv.NODE_COMPILE_CACHE, { recursive: true });
  }
  const usesElectronAsNode = options.nodeCommand == null;
  const command = options.nodeCommand
    ?? options.electronNodeCommand
    ?? await resolvePackagedElectronNodeCommand();
  const childEnv = {
      ...resolvePackagedChildBaseEnv(
        process.env,
        options.app === APP_KEYS.DAEMON,
        resolveSystemProxyEnv(),
        options.app !== APP_KEYS.DAEMON,
      ),
      ...options.env,
      NODE_ENV: "production",
      PATH: resolvePackagedPathEnv(),
      ...compileCacheEnv,
      ...(usesElectronAsNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };
  const generation = await spawnSidecar({
    args: [options.entryPath],
    command,
    cwd: options.paths.runtimeRoot,
    env: childEnv,
    logFd: logHandle.fd,
    resources: {
      dataRoot: options.paths.dataRoot,
      ownerPid: process.pid,
      port: Number(options.env[
        options.app === APP_KEYS.DAEMON ? SIDECAR_ENV.DAEMON_PORT : SIDECAR_ENV.WEB_PORT
      ] ?? 0),
      runtimeRoot: options.paths.runtimeRoot,
    },
    stamp,
  });

  return { app: options.app, child: generation.process, generation, logHandle, logPath, stamp };
}

export function createPackagedSidecarSpawnOptions(input: {
  env: NodeJS.ProcessEnv;
  logFd: number;
  paths: Pick<PackagedNamespacePaths, "runtimeRoot">;
}): {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdio: ["ignore", number, number];
  windowsHide: true;
} {
  return {
    cwd: input.paths.runtimeRoot,
    env: input.env,
    stdio: ["ignore", input.logFd, input.logFd],
    windowsHide: true,
  };
}

/** Attach before readiness; intentional shutdown is marked before requesting stop. */
export function observeDaemonExit(
  child: { exitCode: number | null; signalCode: NodeJS.Signals | null;
    once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown },
  report: (exit: { exit_code: number | null; signal: NodeJS.Signals | null; intentional: boolean; occurred_at: string; reason: 'killed' | 'crash' | 'clean-exit' | 'unknown' }) => Promise<void>,
) {
  let ready = false;
  let intentional = false;
  let exited = child.exitCode !== null || child.signalCode !== null;
  let delivery = Promise.resolve();
  child.once('exit', (code, signal) => {
    if (exited) return;
    exited = true;
    if (!ready) return;
    // The observed child is the sidecar supervisor; it re-raises a target's
    // unforwarded terminating signal (see supervisorExitDisposition), so only a
    // real signal counts as killed. A numeric exit such as 137 stays a crash.
    const targetSignal = signal;
    const reason = intentional ? 'clean-exit' : targetSignal ? 'killed' : code === 0 ? 'clean-exit' : code !== null ? 'crash' : 'unknown';
    const exit = { exit_code: code, signal: targetSignal, intentional, occurred_at: new Date().toISOString(), reason } as const;
    // Invoke synchronously so the reporter can persist before yielding to network I/O.
    try { delivery = report(exit).catch(() => undefined); } catch {}
  });
  return {
    markReady(): boolean {
      if (exited || child.exitCode !== null || child.signalCode !== null) return false;
      ready = true;
      return true;
    },
    beginShutdown(): void { intentional = true; },
    flush(): Promise<void> { return delivery; },
  };
}

export async function closeManagedChild(child: ManagedSidecarChild, observe?: (event: UpdateLifecycleObservation) => Promise<void>): Promise<void> {
  child.daemonExitObserver?.beginShutdown();
  const startedAt = Date.now();
  const appendLifecycleLog = async (message: string): Promise<void> => appendSidecarLifecycleLog(child.logPath, message);
  try {
    await appendLifecycleLog(`[open-design packaged] shutdown requested app=${child.app} pid=${child.child.pid ?? "unknown"}`);
    // A daemon may briefly hold shutdown while committing a desktop handoff.
    // The sidecar generation boundary still owns escalation; packaged only
    // supplies a bounded grace appropriate for that lifecycle operation.
    const stop = await child.generation.stop({ termGraceMs: child.app === APP_KEYS.DAEMON ? 30_000 : 5_000 });
    try {
      await observe?.({ stage: child.app === APP_KEYS.DAEMON ? "cleanup_daemon" : "cleanup_web",
        outcome: stop.remainingPids.length > 0 ? "failed" : stop.forcedPids.length > 0 ? "forced" : "completed",
        duration_ms: Date.now() - startedAt, forced_process_count: stop.forcedPids.length, remaining_process_count: stop.remainingPids.length });
    } catch {}
    if (stop.forcedPids.length > 0) {
      await appendLifecycleLog(`[open-design packaged] graceful shutdown timed out app=${child.app} pid=${child.child.pid ?? "unknown"}; forced=${stop.forcedPids.join(",")}`);
    }
    if (stop.remainingPids.length > 0) {
      throw new Error(`failed to stop packaged ${child.app} sidecar processes: ${stop.remainingPids.join(", ")}`);
    }
    await appendLifecycleLog(`[open-design packaged] exited app=${child.app} pid=${child.child.pid ?? "unknown"} code=${child.child.exitCode ?? "unknown"} signal=${child.child.signalCode ?? "none"}`);
  } finally {
    await child.logHandle.close().catch(() => undefined);
  }
}

export async function registerPackagedWebUrl(
  daemonStamp: SidecarStamp,
  webUrl: string,
  invoke: typeof invokeSidecar = invokeSidecar,
): Promise<void> {
  const result = await invoke<RegisterWebUrlResult>(
    daemonStamp,
    SIDECAR_MESSAGES.REGISTER_WEB_URL,
    { url: webUrl },
    { timeoutMs: 1_200 },
  );
  if (result.accepted !== true) {
    throw new Error("daemon rejected packaged web URL registration");
  }
}

export async function startPackagedSidecars(
  runtime: SidecarRuntimeContext<SidecarStamp>,
  paths: PackagedNamespacePaths,
  options: {
    launchContext?: { app_session_id: string; launch_attempt_id: string } | undefined;
    appVersion: string | null;
    amrProfile: string | null;
    amrEndpointBinding?: AmrEndpointBinding;
    daemonCliEntry: string | null;
    daemonSidecarEntry: string | null;
    electronNodeCommand: string | null;
    nodeCommand: string | null;
    mcpBootstrapCommand: string | null;
    mcpBootstrapArgs: readonly string[];
    telemetryRelayUrl: string | null;
    posthogKey: string | null;
    posthogHost: string | null;
    tracertSpmA?: string | null;
    tracertEndpoint?: string | null;
    velaWebUrl: string | null;
    velaWebUrls?: Record<string, string>;
    /**
     * PR #974 round-5 (lefarcen P2): caller asserts whether a desktop
     * runtime is being started in this packaged process group. The
     * Electron entry passes `true`; `headless.ts` passes `false` so the
     * daemon's import-folder gate stays dormant in headless mode where
     * there is no `shell.openPath` surface and no client to register a
     * secret. Required (no default) so a future packaged caller cannot
     * silently regress the gate by omitting it.
     */
    requireDesktopAuth: boolean;
    webSidecarEntry: string | null;
    webStandaloneRoot: string | null;
    webOutputMode: PackagedWebOutputMode;
    /**
     * Boot-progress hook, fired at each sidecar bring-up boundary: the
     * `"-spawning"` edge just before a child is spawned, and the `"-ready"`
     * edge once it reports a usable URL. The Electron entry forwards these to
     * the splash status line so a slow cold boot shows which phase is underway
     * (and visibly advances the step counter the moment each long native wait
     * clears) instead of a frozen frame; headless callers omit it.
     */
    onPhase?: (phase: "daemon-spawning" | "daemon-ready" | "web-spawning" | "web-ready") => void;
  },
): Promise<PackagedSidecarHandle> {
  const channel = releaseChannelFromVersion(options.appVersion)
    ?? releaseChannelFromNamespace(runtime.namespace, "default")
    ?? "stable";
  await mkdir(paths.namespaceRoot, { recursive: true });
  await mkdir(paths.cacheRoot, { recursive: true });
  await mkdir(paths.dataRoot, { recursive: true });
  await mkdir(paths.logsRoot, { recursive: true });
  await mkdir(paths.desktopLogsRoot, { recursive: true });
  await mkdir(paths.runtimeRoot, { recursive: true });
  await mkdir(paths.updateRoot, { recursive: true });
  await mkdir(paths.electronUserDataRoot, { recursive: true });
  await mkdir(paths.electronSessionDataRoot, { recursive: true });

  const children: ManagedSidecarChild[] = [];
  let shutdownObserver: ((event: UpdateLifecycleObservation) => Promise<void>) | undefined;
  let webSupervisor: { close(): Promise<void> } | null = null;

  const daemonSidecarEntry =
    options.daemonSidecarEntry ?? resolveSidecarEntry("@open-design/daemon", "sidecar");
  const webSidecarEntry =
    options.webSidecarEntry ?? resolveSidecarEntry("@open-design/web", "sidecar");
  const prewarmLog = (message: string): void => {
    void appendSidecarLifecycleLog(join(paths.logsRoot, "launcher", "latest.log"), message);
  };

  try {
    // Issue #5835: on Linux AppImage the payload lives on a fresh FUSE mount
    // with a cold page cache. Read the daemon's cold-start set (bundled node
    // binary + daemon dist) into the page cache BEFORE spawning, so the
    // timed status window covers real daemon work instead of demand-paging
    // ~145 MB through FUSE page fault by page fault. Best-effort and gated
    // to linux+FUSE inside prewarmPackagedFiles; plain-file installs skip.
    await prewarmPackagedFiles(
      resolveDaemonPrewarmTargets({
        nodeCommand: options.nodeCommand,
        daemonSidecarEntry,
        resourceRoot: paths.resourceRoot,
      }),
      { log: prewarmLog },
    );

    options.onPhase?.("daemon-spawning");
    const processInstanceId = randomUUID();
    const daemon = await spawnSidecarChild({
      app: APP_KEYS.DAEMON,
      channel,
      entryPath: daemonSidecarEntry,
      env: { OD_DAEMON_PROCESS_INSTANCE_ID: processInstanceId, ...buildPackagedDaemonSpawnEnv(paths, {
        launchContext: options.launchContext,
        appVersion: options.appVersion,
        amrProfile: options.amrProfile,
        amrEndpointBinding: options.amrEndpointBinding,
        daemonCliEntry: options.daemonCliEntry,
        desktopHandoffEnv: process.env,
        legacyDataDir: process.env.OD_LEGACY_DATA_DIR ?? null,
        mcpBootstrapArgs: options.mcpBootstrapArgs,
        mcpBootstrapCommand: options.mcpBootstrapCommand,
        nodeCommand: options.nodeCommand,
        requireDesktopAuth: options.requireDesktopAuth,
        telemetryRelayUrl: options.telemetryRelayUrl,
        posthogKey: options.posthogKey,
        posthogHost: options.posthogHost,
        tracertSpmA: options.tracertSpmA ?? null,
        tracertEndpoint: options.tracertEndpoint ?? null,
        velaWebUrl: options.velaWebUrl,
        velaWebUrls: options.velaWebUrls,
        shareViewerLaunchEnv: process.env,
      }) },
      electronNodeCommand: options.electronNodeCommand,
      nodeCommand: options.nodeCommand,
      paths,
      runtime,
    });
    daemon.daemonExitObserver = observeDaemonExit(daemon.child, (exit) => reportDaemonExit({
      dataRoot: paths.dataRoot, installationRoot: paths.installationRoot, namespace: runtime.namespace,
      posthogKey: options.posthogKey, posthogHost: options.posthogHost,
      tracertSpmA: options.tracertSpmA ?? null, tracertEndpoint: options.tracertEndpoint ?? null, logPath: daemon.logPath,
      observation: { process_instance_id: processInstanceId,
        app_session_id: options.launchContext?.app_session_id ?? null,
        launch_attempt_id: options.launchContext?.launch_attempt_id ?? null,
        app_version: options.appVersion, occurred_at: exit.occurred_at,
        exit_code: exit.exit_code, signal: exit.signal,
        reason: exit.reason,
        delivered: false },
    }));
    children.push(daemon);
    // The web prewarm overlaps the daemon's boot wait: its read set (web
    // sidecar dist, .next/server chunks, Next framework code) is disjoint
    // from the daemon's already-warm working set, so the FUSE server stays
    // busy on sequential reads while the daemon does CPU/SQLite work.
    const webPrewarm = prewarmPackagedFiles(
      resolveWebPrewarmTargets({
        webSidecarEntry,
        webStandaloneRoot: options.webStandaloneRoot,
      }),
      { log: prewarmLog },
    );
    const daemonStatus = await waitForStatus<DaemonStatusSnapshot>(
      {
        label: APP_KEYS.DAEMON,
        read: async (timeoutMs) => await getSidecarStatus<DaemonStatusSnapshot>(daemon.stamp, {
          generationPid: daemon.generation.process.pid,
          timeoutMs,
        }),
      },
      (status) => status.url != null,
      resolveDaemonStatusTimeoutMs(),
      // Race the IPC polling against the daemon child's exit. Without
      // this, a daemon that throws at startup (LegacyMigrationError on
      // invalid OD_LEGACY_DATA_DIR, existing target payload, symlink,
      // marker write failure) leaves the packaged app waiting the full
      // 30-minute migration budget for a process that already died.
      { child: daemon.child, logPath: logPathFor(paths, APP_KEYS.DAEMON) },
    );
    if (daemonStatus.url == null) throw new Error("daemon did not report a URL");
    daemon.daemonExitObserver.markReady();
    options.onPhase?.("daemon-ready");

    // The web payload must be in the page cache before the web sidecar
    // enters its own timed status window.
    await webPrewarm;

    // Resolved out here rather than inside `spawnWeb`: the null check
    // above narrows `daemonStatus.url` to string, but TypeScript drops
    // property narrowing inside a closure that could run later.
    const daemonPort = extractPort(daemonStatus.url);

    const supervisor = createWebSidecarSupervisor<ManagedSidecarChild, WebStatusSnapshot>({
      closeChild: (child) => closeManagedChild(child, shutdownObserver),
      hasExited: (web) => web.child.exitCode !== null || web.child.signalCode !== null,
      onExit: (web, listener) => web.child.once("exit", listener),
      registerUrl: async (url) => await registerPackagedWebUrl(daemon.stamp, url),
      spawn: async () => await spawnSidecarChild({
        app: APP_KEYS.WEB,
        channel,
        entryPath: webSidecarEntry,
        env: {
          [SIDECAR_ENV.DAEMON_PORT]: daemonPort,
          [SIDECAR_ENV.WEB_PORT]: "0",
          ...(options.webStandaloneRoot == null ? {} : { OD_WEB_STANDALONE_ROOT: options.webStandaloneRoot }),
          OD_WEB_OUTPUT_MODE: options.webOutputMode,
          PORT: "0",
        },
        electronNodeCommand: options.electronNodeCommand,
        nodeCommand: options.nodeCommand,
        paths,
        runtime,
      }),
      waitUntilReady: async (web) => await waitForStatus<WebStatusSnapshot>(
        {
          label: APP_KEYS.WEB,
          read: async (timeoutMs) => await getSidecarStatus<WebStatusSnapshot>(web.stamp, {
            generationPid: web.generation.process.pid,
            timeoutMs,
          }),
        },
        (candidate) => candidate.url != null,
        // Web has no legacy-migration path, so it uses the plain platform
        // baseline (still widened on win32, where AV scanning can also slow the
        // web sidecar's first bind) rather than resolveDaemonStatusTimeoutMs.
        baseStatusTimeoutMs(),
        { child: web.child, logPath: logPathFor(paths, APP_KEYS.WEB) },
      ),
    });
    webSupervisor = supervisor;

    // Phase callbacks drive the splash screen, so they stay on the
    // first-boot path only: a mid-session respawn must not rewind the
    // user's splash back to "web-spawning".
    options.onPhase?.("web-spawning");
    const webStatus = await supervisor.start();
    options.onPhase?.("web-ready");

    return {
      daemon: daemonStatus,
      web: webStatus,
      currentWebUrl: supervisor.currentUrl,
      async close(observe) {
        daemon.daemonExitObserver?.beginShutdown();
        shutdownObserver = observe;
        const closeErrors: unknown[] = [];
        await supervisor.close().catch((error: unknown) => {
          closeErrors.push(error);
          console.error("failed to close packaged web sidecar", error);
        });
        for (const child of [...children].reverse()) {
          await closeManagedChild(child, observe).catch((error: unknown) => {
            closeErrors.push(error);
            console.error(`failed to close packaged ${child.app} sidecar`, error);
          });
        }
        if (closeErrors.length > 0) {
          throw new AggregateError(closeErrors, "failed to close packaged sidecars");
        }
      },
    };
  } catch (error) {
    for (const child of children) child.daemonExitObserver?.beginShutdown();
    await webSupervisor?.close().catch(() => undefined);
    for (const child of [...children].reverse()) {
      await closeManagedChild(child).catch(() => undefined);
    }
    throw error;
  }
}
