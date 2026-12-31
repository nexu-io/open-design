import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { releaseChannelFromNamespace, releaseChannelFromVersion } from "@open-design/release";
import {
  bootstrapSidecarProcess,
  isCurrentSidecarLauncher,
  readCurrentSidecarStamp,
  type SidecarStamp,
} from "@open-design/sidecar";
import { APP_KEYS, SIDECAR_MODES, SIDECAR_SOURCES } from "@open-design/sidecar-proto";

import { PACKAGED_NAMESPACE_BASE_ROOT_ENV, type PackagedConfig } from "./config.js";
import {
  runPackagedHeadless,
  runPackagedMcpActionAgainstExistingDaemon,
  type PackagedHeadlessRequest,
} from "./headless-runtime.js";
import {
  findExistingPackagedDesktopOwner,
  inspectExistingDesktopForLauncher,
} from "./launcher-after-quit.js";
import { resolvePackagedNamespacePaths } from "./paths.js";
import { findPackagedDeeplinkArg } from "./payload-desktop-launch.js";

/** The bundled `linux-headless-entry.ts`, a sibling of every packaged entry. */
const LINUX_HEADLESS_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "linux-headless.mjs");

/**
 * Run a packaged Linux headless launch. The generation it supervises is always
 * the Node entry, never an Electron browser process: Chromium aborts with
 * SIGTRAP when its GPU process is killed and cannot be relaunched, which is
 * what stopping a systemd scope does to every process in it.
 *
 * @returns the exit code of a finished launcher, or null in the generation,
 * which keeps running.
 */
export async function runLinuxHeadless(
  packagedConfig: PackagedConfig,
  request: PackagedHeadlessRequest,
  appArgs: readonly string[],
): Promise<number | null> {
  const currentStamp = (() => {
    try { return readCurrentSidecarStamp(); } catch { return null; }
  })();
  const namespace = currentStamp?.namespace ?? packagedConfig.namespace;
  const config = { ...packagedConfig, namespace };
  const paths = resolvePackagedNamespacePaths(config, namespace, process.env);
  const stamp: SidecarStamp = {
    app: APP_KEYS.DESKTOP,
    channel: currentStamp?.channel
      ?? releaseChannelFromVersion(config.appVersion)
      ?? releaseChannelFromNamespace(namespace, "default")
      ?? "stable",
    mode: "headless",
    namespace,
    source: currentStamp?.source ?? SIDECAR_SOURCES.PACKAGED,
  };
  const deeplinkUrl = findPackagedDeeplinkArg(appArgs);

  // Only a launcher decides whether a generation is needed; the generation it
  // starts must not answer the same request a second time.
  if (currentStamp == null || isCurrentSidecarLauncher()) {
    if (await runPackagedMcpActionAgainstExistingDaemon(request, stamp)) return 0;
    if (request.mcpInstallAgent != null) {
      const owner = await findExistingPackagedDesktopOwner(stamp, {
        modes: [SIDECAR_MODES.RUNTIME, "headless"],
      });
      if (owner != null) {
        throw new Error(
          `Cannot install MCP while the existing ${owner.stamp.mode} desktop runtime has no healthy daemon. Quit Open Design and retry.`,
        );
      }
    }
    const existing = await inspectExistingDesktopForLauncher(stamp, {
      deeplinkUrl,
      logger: console,
      modes: [SIDECAR_MODES.RUNTIME, "headless"],
      paths,
    });
    if (existing.action === "exit") return 0;
  }

  const launched = await bootstrapSidecarProcess(
    stamp,
    { dataRoot: paths.dataRoot, ownerPid: null, port: 0, runtimeRoot: paths.runtimeRoot },
    {
      args: [LINUX_HEADLESS_ENTRY, ...appArgs],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        // Electron may have been given another data root by a switch that the
        // Node entry cannot see.
        [PACKAGED_NAMESPACE_BASE_ROOT_ENV]: config.namespaceBaseRoot,
      },
    },
  );
  if (launched) return 0;

  const existing = await inspectExistingDesktopForLauncher(stamp, {
    deeplinkUrl,
    incomingVersion: config.appVersion,
    logger: console,
    paths,
  });
  if (existing.action === "exit") return 0;
  await runPackagedHeadless(config, request);
  return null;
}
