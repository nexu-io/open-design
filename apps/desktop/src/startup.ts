import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { type PolicySnapshot, type KernelState, createInitialKernelState, dispatchKernel, evaluatePolicyCore } from "@open-design/desktop-core";
import type { DistributionManifest } from "@open-design/bridge-contract";

// Capture the desktop root before Electron redirects its storage to Chromium's profile.
export function configureDesktopPaths(app: Pick<Electron.App, "getPath" | "setPath" | "isReady">): string {
  const root = join(app.getPath("userData"), "unified-v1");
  const profileDir = join(root, "profile");
  mkdirSync(profileDir, { recursive: true });
  app.setPath("userData", profileDir);
  if (app.isReady()) throw Error("Session setup ran after ready");
  app.setPath("sessionData", profileDir);
  return root;
}

export function localPolicy(manifest: DistributionManifest, telemetryDisabled = false): PolicySnapshot {
  const policy = evaluatePolicyCore({
    builtInDefaults: {
      privilegedDocuments: manifest.privilegedDocuments,
      minBundledConfigSequence: 1,
      minBundledReleasesSequence: 1,
      defaultShellVersion: manifest.minReleaseVersion,
    },
    mdm: { telemetryDisabled },
    wallClockMs: Date.now(),
  });
  if (policy.source === "built-in") console.warn("Desktop policy: built-in (no signed policy source)");
  return policy;
}

// Only the GUI lock owner arms the sentinel. A demo or second instance cannot clear it.
export function armStartup(root: string, version: string): { crashes: number; clear(): void; restore(): void } {
  const filePath = join(root, "boot-sentinel.json");
  const file = new SafeJsonFile({
    filePath,
    schema: z.strictObject({ version: z.string(), crashes: z.number().int().nonnegative() }),
    currentReaderVersion: 1, currentWriterVersion: 1,
  });
  let crashes = 0;
  try {
    const previous = file.read();
    if (previous && previous.writerVersion !== 1) throw Error("Unknown sentinel version");
    if (previous?.data.version === version) crashes = previous.data.crashes;
  } catch {
    // Treat unreadable evidence as one unfinished launch. Only move a regular
    // file in the lock owner's directory. Never follow or replace a link.
    crashes = 1;
    try {
      if (realpathSync.native(root) !== resolve(root) || !lstatSync(filePath).isFile()) {
        throw Error("Unsafe sentinel");
      }
      renameSync(filePath, filePath + ".corrupt-" + randomUUID());
    } catch {
      console.warn("Startup sentinel unavailable, leaving it untouched");
      return { crashes, clear() {}, restore() {} };
    }
  }
  function persist(count: number): void {
    try { file.write({ version, crashes: count }); }
    catch { console.warn("Unable to persist startup sentinel"); }
  }
  persist(crashes + 1);
  return { crashes, clear: () => persist(0), restore: () => persist(crashes) };
}

export function initialState(shellVersion: string, crashCountOnDisk: number): KernelState {
  const initial = createInitialKernelState({ shellVersion, currentArch: process.arch === "x64" ? "x64" : "arm64" });
  return dispatchKernel(initial, {
    type: "BOOT_PRE_READY", shellVersion, gpuFingerprintHash: initial.boot.gpuFingerprintHash,
    crashCountOnDisk, monotonicNowMs: Math.round(performance.now()),
  })[0];
}
