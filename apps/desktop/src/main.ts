import { resumeBindingRecovery, runAccountEffect, type AccountEffect, type LookupBinding } from "./account-effects.js";
import { shutdownLocal, type FlushResult } from "./shutdown.js";
import { initialState, localPolicy, type armStartup } from "./startup.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DistributionManifestSchema, type DistributionManifest } from "@open-design/bridge-contract";
import {
  DisposableScope,
  dispatchKernel,
  type KernelState, type KernelInput, type KernelEffect, type PolicySnapshot,
} from "@open-design/desktop-core";
import { type HealthReports, HardenedSqliteStore, initializeDesktopDataLayout } from "@open-design/desktop-adapters";
import { createHostInfoCapability } from "./capabilities.js";
import { CapabilityIpcTransport } from "./ipc-transport.js";

export interface DesktopShellRuntime {
  readonly reports?: HealthReports | undefined;
  readonly dataRootDir: string;
  readonly manifest: DistributionManifest;
  readonly policy: PolicySnapshot;
  readonly appScope: DisposableScope;
  readonly transport: CapabilityIpcTransport;
  readonly shellStore: HardenedSqliteStore;
  dispatch(input: KernelInput): readonly KernelEffect[];
  runAccountEffect(effect: AccountEffect): Promise<readonly KernelEffect[]>;
  getState(): Readonly<KernelState>;
  shutdown(reason?: "user-quit" | "os-session-end"): FlushResult | undefined;
}

export function loadDistributionManifest(): DistributionManifest {
  const manifestPath = fileURLToPath(new URL("../distributions/opendesign.json", import.meta.url));
  return DistributionManifestSchema.parse(JSON.parse(readFileSync(manifestPath, "utf8")));
}

export function bootstrapDesktopShell(
  dataRootDir: string, lookupBinding?: LookupBinding,
  gui?: { reports?: HealthReports | undefined; startup: ReturnType<typeof armStartup>; route: (url: string) => void },
): DesktopShellRuntime {
  const manifest = loadDistributionManifest();
  const appScope = new DisposableScope("app", manifest.distributionId);
  const { paths } = initializeDesktopDataLayout(dataRootDir, 1, 1);
  const shellStore = HardenedSqliteStore.open(paths.shellStateDbPath);
  appScope.addCleanup(() => shellStore.close());

  const policy = localPolicy(manifest);
  let state = initialState(manifest.minReleaseVersion, gui?.startup.crashes ?? 0);

  const transport = new CapabilityIpcTransport();
  transport.register(createHostInfoCapability(manifest, () => state.boot.safeModeActive));

  const runtime: DesktopShellRuntime = {
    reports: gui?.reports, dataRootDir: paths.rootDir, manifest, policy, appScope, transport, shellStore,
    dispatch(input) {
      const { deferredCompletion } = state;
      const [next, effects] = dispatchKernel(state, input);
      state = next;
      for (const effect of effects) {
        if (effect.type === "CLEAR_BOOT_SENTINEL") gui?.startup.clear();
        if (effect.type === "ROUTE_DEEPLINK") gui?.route(effect.url);
      }
      resumeBindingRecovery(runtime, deferredCompletion, lookupBinding);
      return effects;
    },
    runAccountEffect(effect) { return runAccountEffect(runtime, effect, next => { state = next; }, lookupBinding); },
    getState: () => state,
    shutdown(reason = "user-quit") {
      const result = shutdownLocal(runtime, reason);
      if (result === "complete" && !state.boot.guiReady &&
          state.boot.consecutiveBootCrashes === gui?.startup.crashes) gui.startup.restore();
      return result;
    },
  };
  return runtime;
}
