import { createHash } from "node:crypto";
import type { PrivilegedDocumentRule } from "@open-design/bridge-contract";

export interface ConfigEnvelopePayload {
  readonly sequence: number;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  readonly privilegedDocuments: readonly PrivilegedDocumentRule[];
  readonly disableHardwareAcceleration: boolean;
}

export interface ReleasesEnvelopePayload {
  readonly sequence: number;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  readonly recommendedMinShellVersion: string;
  readonly requiredMinShellVersion: string;
  readonly arm64MigrationEnabled: {
    readonly darwin: boolean;
    readonly win32: boolean;
  };
  readonly revokedShellVersions: readonly string[];
}

export interface TightenOnlyMdmOverrides {
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly forceDisableHardwareAcceleration?: boolean | undefined;
  readonly disableAutoUpdates?: boolean | undefined;
}

export interface PolicySnapshot {
  readonly configSequence: number;
  readonly releasesSequence: number;
  readonly privilegedDocuments: readonly PrivilegedDocumentRule[];
  readonly disableHardwareAcceleration: boolean;
  readonly disableAutoUpdates: boolean;
  readonly recommendedMinShellVersion: string;
  readonly requiredMinShellVersion: string;
  readonly arm64MigrationEnabled: {
    readonly darwin: boolean;
    readonly win32: boolean;
  };
  readonly revokedShellVersions: readonly string[];
  readonly source: "built-in" | "verified-envelopes";
  readonly effectivePolicyDigest: string;
}

export interface PolicyEvaluationInput {
  readonly builtInDefaults: {
    readonly privilegedDocuments: readonly PrivilegedDocumentRule[];
    readonly minBundledConfigSequence: number;
    readonly minBundledReleasesSequence: number;
    readonly defaultShellVersion: string;
  };
  readonly verifiedConfig: ConfigEnvelopePayload | null;
  readonly verifiedReleases: ReleasesEnvelopePayload | null;
  readonly mdm?: TightenOnlyMdmOverrides | undefined;
  readonly wallClockMs: number;
}

const CLOCK_SKEW_NOT_BEFORE_GRACE_MS = 24 * 60 * 60 * 1_000;

function isWithinValidityWindow(notBeforeMs: number, notAfterMs: number, wallClockMs: number): boolean {
  return wallClockMs >= notBeforeMs - CLOCK_SKEW_NOT_BEFORE_GRACE_MS && wallClockMs <= notAfterMs;
}

function tightenPrivilegedDocuments(
  docs: readonly PrivilegedDocumentRule[],
  mdmAllowedOrigins: readonly string[] | undefined,
): readonly PrivilegedDocumentRule[] {
  if (mdmAllowedOrigins === undefined) return docs;
  const allow = new Set(mdmAllowedOrigins);
  return docs.filter((rule) => allow.has(rule.origin));
}

function computeDigest(snapshotWithoutDigest: Omit<PolicySnapshot, "effectivePolicyDigest">): string {
  return createHash("sha256").update(JSON.stringify(snapshotWithoutDigest)).digest("hex").slice(0, 24);
}

/**
 * Pure dual-envelope TUF + tighten-only MDM evaluator.
 * Reused identically in PreReadySync (sync, offline) and runtime async refresh.
 */
export function evaluatePolicyCore(input: PolicyEvaluationInput): PolicySnapshot {
  const { builtInDefaults, verifiedConfig, verifiedReleases, mdm, wallClockMs } = input;

  const configValid =
    verifiedConfig !== null &&
    verifiedConfig.sequence >= builtInDefaults.minBundledConfigSequence &&
    isWithinValidityWindow(verifiedConfig.notBeforeMs, verifiedConfig.notAfterMs, wallClockMs);

  const releasesValid =
    verifiedReleases !== null &&
    verifiedReleases.sequence >= builtInDefaults.minBundledReleasesSequence &&
    isWithinValidityWindow(verifiedReleases.notBeforeMs, verifiedReleases.notAfterMs, wallClockMs);

  const baseDocs = configValid ? verifiedConfig.privilegedDocuments : builtInDefaults.privilegedDocuments;
  const privilegedDocuments = tightenPrivilegedDocuments(baseDocs, mdm?.allowedOrigins);

  const disableHardwareAcceleration =
    (configValid ? verifiedConfig.disableHardwareAcceleration : false) ||
    mdm?.forceDisableHardwareAcceleration === true;

  const disableAutoUpdates = mdm?.disableAutoUpdates === true;

  const base: Omit<PolicySnapshot, "effectivePolicyDigest"> = {
    configSequence: configValid ? verifiedConfig.sequence : builtInDefaults.minBundledConfigSequence,
    releasesSequence: releasesValid
      ? verifiedReleases.sequence
      : builtInDefaults.minBundledReleasesSequence,
    privilegedDocuments,
    disableHardwareAcceleration,
    disableAutoUpdates,
    recommendedMinShellVersion: releasesValid
      ? verifiedReleases.recommendedMinShellVersion
      : builtInDefaults.defaultShellVersion,
    requiredMinShellVersion: releasesValid
      ? verifiedReleases.requiredMinShellVersion
      : builtInDefaults.defaultShellVersion,
    arm64MigrationEnabled: releasesValid
      ? verifiedReleases.arm64MigrationEnabled
      : { darwin: false, win32: false },
    revokedShellVersions: releasesValid ? verifiedReleases.revokedShellVersions : [],
    source: configValid && releasesValid ? "verified-envelopes" : "built-in",
  };

  return Object.freeze({
    ...base,
    effectivePolicyDigest: computeDigest(base),
  });
}
