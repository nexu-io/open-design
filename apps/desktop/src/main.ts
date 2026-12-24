import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DistributionManifestSchema,
  type DistributionManifest,
} from "@open-design/bridge-contract";
import {
  DisposableScope,
  coordinateKernel,
  createInitialKernelState,
  evaluatePolicyCore,
  type KernelState, type KernelInput, type KernelEffect,
  type PolicySnapshot,
} from "@open-design/desktop-core";
import { HardenedSqliteStore, initializeDesktopDataLayout } from "@open-design/desktop-adapters";
import { createHostInfoCapability } from "./capabilities.js";
import { CapabilityIpcTransport } from "./ipc-transport.js";

export interface DesktopShellRuntime {
  readonly manifest: DistributionManifest;
  readonly policy: PolicySnapshot;
  readonly appScope: DisposableScope;
  readonly transport: CapabilityIpcTransport;
  readonly shellStore: HardenedSqliteStore;
  dispatch(input: KernelInput): readonly KernelEffect[];
  getState(): Readonly<KernelState>;
  shutdown(reason?: "user-quit" | "os-session-end"): void;
}

export function loadDistributionManifest(): DistributionManifest {
  const manifestPath = fileURLToPath(new URL("../distributions/opendesign.json", import.meta.url));
  return DistributionManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
}

export function bootstrapDesktopShell(dataRootDir: string): DesktopShellRuntime {
  const manifest = loadDistributionManifest();
  const appScope = new DisposableScope("app", manifest.distributionId);
  const { paths } = initializeDesktopDataLayout(dataRootDir, 1, 1);
  const shellStore = HardenedSqliteStore.open(paths.shellStateDbPath);
  appScope.addCleanup(() => shellStore.close());

  const policy = evaluatePolicyCore({
    builtInDefaults: {
      privilegedDocuments: manifest.privilegedDocuments,
      minBundledConfigSequence: 1,
      minBundledReleasesSequence: 1,
      defaultShellVersion: manifest.minReleaseVersion,
    },
    verifiedConfig: null,
    verifiedReleases: null,
    wallClockMs: Date.now(),
  });

  let state = createInitialKernelState({ shellVersion: manifest.minReleaseVersion });
  [state] = coordinateKernel(state, {
    type: "BOOT_PRE_READY",
    shellVersion: manifest.minReleaseVersion,
    gpuFingerprintHash: "gpu_default",
    crashCountOnDisk: 0,
    monotonicNowMs: Math.round(performance.now()),
  });

  const transport = new CapabilityIpcTransport();
  transport.register(createHostInfoCapability(manifest, () => state.boot.safeModeActive));

  return {
    manifest, policy, appScope, transport, shellStore,
    dispatch(input) { const [next, effects] = coordinateKernel(state, input); state = next; return effects; },
    getState: () => state,
    shutdown(reason: "user-quit" | "os-session-end" = "user-quit") {
      [state] = coordinateKernel(state, { type: "QUIT_REQUESTED", reason, webContentsIds: [], monotonicNowMs: Math.round(performance.now()) });
      shellStore.checkpointWal();
      appScope.dispose("shell_shutdown");
    },
  };
}
