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
