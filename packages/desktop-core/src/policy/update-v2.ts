import { createHash } from "node:crypto";
import { z } from "zod";
import type { PolicySnapshot } from "./evaluate-policy.js";

const version = z.string().regex(/^(?:(?:0|[1-9]\d{0,5})\.){2}(?:0|[1-9]\d{0,5})-beta\.(?:0|[1-9]\d{0,5})$/);
const target = z.strictObject({
  arch: z.enum(["arm64", "x64"]), version,
  size: z.int().positive().max(1024 ** 3),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  filename: z.string(),
});
const system = z.strictObject({
  paused: z.boolean(),
  percentage: z.int().min(0).max(100),
  minVersion: version.nullable(),
  revoked: z.array(version),
  targets: z.array(target).max(2),
});
const schema = z.strictObject({
  schema: z.literal(2),
  product: z.literal("opendesign-next-test"),
  channel: z.enum(["test", "beta"]),
  sequence: z.int().positive(),
  notBeforeMs: z.int().nonnegative(),
  notAfterMs: z.int().positive(),
  darwin: system, win32: system,
});
export interface UpdatePackageV2 {
  arch: "arm64" | "x64";
  version: string;
  size: number;
  sha256: string;
  filename: string;
}
interface Rollout {
  paused: boolean;
  percentage: number;
  minVersion: string | null;
  revoked: string[];
  targets: UpdatePackageV2[];
}
export interface UpdateFeedV2 {
  schema: 2;
  product: "opendesign-next-test";
  channel: "test" | "beta";
  sequence: number;
  notBeforeMs: number;
  notAfterMs: number;
  darwin: Rollout;
  win32: Rollout;
}

export function compareBetaVersions(a: string, b: string): number {
  const parts = (v: string): number[] => version.parse(v).split(/\.|-beta\./).map(Number);
  const left = parts(a), right = parts(b);
  for (const [i, n] of left.entries()) if (n !== right[i]) return n - right[i]!;
  return 0;
}

export function parseUpdateFeedV2(input: unknown): UpdateFeedV2 {
  const feed = schema.parse(input);
  const duration = feed.notAfterMs - feed.notBeforeMs;
  if (duration <= 0 || duration > 14 * 86400000) throw Error("Invalid feed window");
  for (const platform of ["darwin", "win32"] as const) {
    const { paused, percentage, minVersion, revoked, targets } = feed[platform];
    if ((paused || !targets.length) && percentage !== 0 ||
        minVersion && percentage !== 100 ||
        new Set(revoked).size !== revoked.length ||
        new Set(targets.map(t => t.arch)).size !== targets.length) throw Error("Invalid rollout");
    for (const t of targets) {
      const ext = platform === "darwin" ? "zip" : "exe";
      if ((platform === "win32" && t.arch !== "x64") ||
          t.filename !== `OpenDesign-${t.version}-${platform}-${t.arch}.${ext}` ||
          (percentage && revoked.includes(t.version)) ||
          (minVersion && compareBetaVersions(minVersion, t.version) > 0)) throw Error("Invalid target");
    }
  }
  return feed;
}

export function updateCohortV2(feed: UpdateFeedV2, platform: "darwin" | "win32", seed: Uint8Array): number {
  if (seed.byteLength !== 16) throw Error("Invalid cohort seed");
  return createHash("sha256").update([feed.product, feed.channel, platform, ""].join("\0"))
    .update(seed).digest().readUInt32BE();
}

export interface UpdateAdmissionV2 {
  feed: UpdateFeedV2;
  now: number;
  online: boolean;
  platform: "darwin" | "win32";
  effectiveArch: UpdatePackageV2["arch"];
  currentVersion: string;
  cohort: number | undefined;
  policy: Pick<PolicySnapshot, "disableAutoUpdates" | "primaryRootRevoked" | "revokedShellVersions" |
    "source" | "requiredMinShellVersion">;
  floorEnabled?: boolean;
  staged?: Pick<UpdatePackageV2, "version" | "sha256">;
}

// Call with a freshly verified feed for both discovery and final commit.
// An unavailable upgrade path never blocks new work.
export function admitUpdateV2(input: UpdateAdmissionV2): {
  item: UpdatePackageV2; blockNewTasks: boolean;
} | undefined {
  const { feed, now, policy, currentVersion, cohort, staged } = input;
  const os = feed[input.platform];
  const item = os.targets.find(t => t.arch === input.effectiveArch);
  if (!input.online || !Number.isSafeInteger(now) || now < feed.notBeforeMs || now >= feed.notAfterMs ||
      policy.disableAutoUpdates || policy.primaryRootRevoked || os.paused || !os.percentage || !item ||
      os.revoked.includes(item.version) || policy.revokedShellVersions.includes(item.version) ||
      !version.safeParse(currentVersion).success || compareBetaVersions(item.version, currentVersion) <= 0 ||
      (staged && (item.version !== staged.version || item.sha256 !== staged.sha256))) return;
  if (os.percentage < 100 && (cohort === undefined || !Number.isInteger(cohort) || cohort < 0 ||
      cohort >= Math.floor(os.percentage * 2 ** 32 / 100))) return;

  let min = os.minVersion;
  const local = policy.requiredMinShellVersion;
  if (policy.source === "verified-envelopes" && version.safeParse(local).success &&
      (!min || compareBetaVersions(local, min) > 0)) min = local;
  return { item, blockNewTasks: input.floorEnabled === true && !!min &&
    compareBetaVersions(currentVersion, min) < 0 && compareBetaVersions(item.version, min) >= 0 };
}
