import { handOffUpdate } from "./recovery.js";
import { resolve } from "node:path";
import { isUpdateVersion, type stageUpdate, type UpdateSource, type UpdateTarget } from "./feed.js";
import { checkMacLocation, prepareMacUpdate, UpdateLocationError } from "./mac.js";
import { windowsInstaller } from "./windows.js";

export function selectUpdateTarget(
  source: UpdateSource, platform: string, arch: string, version: string,
): UpdateTarget | undefined {
  if (!source.url.startsWith("https://") || !source.publicKeyPem || !isUpdateVersion(version)) return;
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return { platform, arch, version };
  if (platform === "win32" && arch === "x64") return { platform, arch, version };
}

function downloadDirectory(read: () => string): string {
  try { return read(); } catch { throw new UpdateLocationError(); }
}

export async function checkUpdateLocation(
  target: UpdateTarget, execPath: string, downloads: () => string, signal: AbortSignal,
): Promise<void> {
  if (target.platform === "darwin") {
    await checkMacLocation(resolve(execPath, "../../.."), downloadDirectory(downloads), signal);
  }
}

export async function prepareUpdate(
  staged: NonNullable<Awaited<ReturnType<typeof stageUpdate>>>, target: UpdateTarget,
  host: { dataRoot: string; downloads(): string; team: string; identifier: string; execPath: string; relaunch(execPath: string): void },
  signal: AbortSignal,
): Promise<{ assertReady?(): void; recheck(deadline: AbortSignal): Promise<void>; install(expires?: number): Promise<void>; discard(): Promise<void> }> {
  if (target.platform !== staged.item.platform || target.arch !== staged.item.arch) throw Error("Wrong update target");
  const tracked = (install: (expires?: number) => Promise<void>) => (expires?: number) =>
    handOffUpdate(host.dataRoot, target.version, staged.item.version, target.platform, () => install(expires));
  if (target.platform === "darwin") {
    const mac = await prepareMacUpdate(staged.file, staged.item, resolve(host.execPath, "../../.."),
      target.version, host.team, host.identifier, host.dataRoot, signal, downloadDirectory(host.downloads));
    await staged.dispose().catch(() => {});
    return {
      discard: mac.discard, recheck: mac.recheck,
      install: tracked(async expires => { await mac.install(expires); host.relaunch(host.execPath); }),
    };
  }
  const windows = await windowsInstaller(staged.file, staged.item, target.version, signal);
  return {
    recheck: windows.recheck, assertReady: windows.assertReady, install: tracked(windows.install),
    async discard() {
      windows.discard();
      await staged.dispose();
    },
  };
}

/**
 * Band 2 (updater): Allowed to import Band 0 + Band 1 ONLY (no sibling Band 2 imports).
 */
export interface EffectiveUpdateArchResult {
  readonly effectiveArch: "arm64" | "x64";
  readonly crossArchDeltaAllowed: boolean;
  readonly feedPath: string;
}

export function resolveEffectiveUpdateArch(params: {
  readonly platform: "darwin" | "win32";
  readonly currentArch: "arm64" | "x64";
  readonly runningUnderArm64Translation: boolean;
  readonly arm64MigrationEnabled: boolean;
  readonly channel: "alpha" | "test" | "stable";
}): EffectiveUpdateArchResult {
  const effectiveArch: "arm64" | "x64" =
    params.runningUnderArm64Translation && params.arm64MigrationEnabled
      ? "arm64"
      : params.currentArch;
  const crossArchDeltaAllowed = effectiveArch === params.currentArch;
  const osPrefix = params.platform === "darwin" ? "mac" : "win";
  const manifestName = params.platform === "darwin" ? "latest-mac.yml" : "latest.yml";
  return {
    effectiveArch,
    crossArchDeltaAllowed,
    feedPath: `/${params.channel}/${osPrefix}-${effectiveArch}/${manifestName}`,
  };
}
