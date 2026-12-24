import { z } from "zod";
import {
  HostInfoSchema,
  defineCapability,
  type CapabilityDefinition,
  type DistributionManifest,
  type HostInfo,
} from "@open-design/bridge-contract";
import { consumeAuthorizedCall, type AuthorizedCall } from "@open-design/desktop-core";

export function createHostInfoCapability(
  manifest: DistributionManifest,
  isSafeMode: () => boolean,
): CapabilityDefinition<Record<string, never>, HostInfo, AuthorizedCall<Record<string, never>>> {
  return defineCapability<Record<string, never>, HostInfo, AuthorizedCall<Record<string, never>>>({
    name: "host.info",
    allowedRoles: ["studio-main", "recovery-workbench"],
    rateLimitClass: "standard",
    inputSchema: z.strictObject({}),
    outputSchema: HostInfoSchema,
    async handle() {
      return {
        appId: manifest.appId,
        shellVersion: manifest.minReleaseVersion,
        bridgeLevel: 1,
        platform:
          process.platform === "win32"
            ? "win32"
            : process.platform === "linux"
              ? "linux"
              : "darwin",
        arch: process.arch === "x64" ? "x64" : "arm64",
        features: ["jobs.v1"],
        safeMode: isSafeMode(),
      };
    },
  }, consumeAuthorizedCall);
}
