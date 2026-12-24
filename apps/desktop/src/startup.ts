import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { type PolicySnapshot, type KernelState, createInitialKernelState, dispatchKernel, evaluatePolicyCore } from "@open-design/desktop-core";
import type { DistributionManifest } from "@open-design/bridge-contract";

export function localPolicy(manifest: DistributionManifest): PolicySnapshot {
  const policy = evaluatePolicyCore({
    builtInDefaults: {
      privilegedDocuments: manifest.privilegedDocuments,
      minBundledConfigSequence: 1,
      minBundledReleasesSequence: 1,
      defaultShellVersion: manifest.minReleaseVersion,
    },
    wallClockMs: Date.now(),
  });
  if (policy.source === "built-in") console.warn("Desktop policy: built-in (no signed policy source)");
  return policy;
}

// Only the GUI lock owner arms the sentinel. A demo or second instance cannot clear it.
export function armStartup(root: string, version: string): { crashes: number; clear(): void } {
  const file = new SafeJsonFile({
    filePath: join(root, "boot-sentinel.json"),
    schema: z.strictObject({ version: z.string(), crashes: z.number().int().nonnegative() }),
    currentReaderVersion: 1, currentWriterVersion: 1,
  });
  const previous = file.read()?.data;
  const crashes = previous?.version === version ? previous.crashes : 0;
  file.write({ version, crashes: crashes + 1 });
  return {
    crashes,
    clear() {
      try { file.write({ version, crashes: 0 }); }
      catch { console.warn("Unable to clear startup sentinel"); }
    },
  };
}

export function initialState(shellVersion: string, crashCountOnDisk: number): KernelState {
  const initial = createInitialKernelState({ shellVersion });
  return dispatchKernel(initial, {
    type: "BOOT_PRE_READY", shellVersion, gpuFingerprintHash: initial.boot.gpuFingerprintHash,
    crashCountOnDisk, monotonicNowMs: Math.round(performance.now()),
  })[0];
}
