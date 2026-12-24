import { createHash, sign, verify } from "node:crypto";
import {
  PrivilegedDocumentRuleSchema,
  isPrivilegedStudioDocument,
  type PrivilegedDocumentRule,
} from "@open-design/bridge-contract";

export type RootKeyId = "primary" | "recovery";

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

export interface SignedPolicyEnvelope<TPayload> {
  readonly keyId: RootKeyId;
  readonly payload: TPayload;
  readonly canonicalJson: string;
  readonly signatureBase64: string;
}

export interface RootTakeoverPayload {
  readonly action: "revoke_primary_root";
  readonly minSequence: number;
  readonly issuedAtMs: number;
}

export interface PolicyTrustAnchors {
  readonly primaryRootPublicKeyPem: string;
  readonly recoveryRootPublicKeyPem: string;
  readonly primaryRevokedByTakeover?: boolean | undefined;
}

export interface TightenOnlyMdmOverrides {
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly forceDisableHardwareAcceleration?: boolean | undefined;
  readonly disableAutoUpdates?: boolean | undefined;
}

export interface PolicySnapshot {
  readonly activeRootKeyId: RootKeyId;
  readonly primaryRootRevoked: boolean;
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
  readonly trustAnchors?: PolicyTrustAnchors | undefined;
  readonly takeoverCertificate?: SignedPolicyEnvelope<RootTakeoverPayload> | null | undefined;
  readonly signedConfig?: SignedPolicyEnvelope<ConfigEnvelopePayload> | null | undefined;
  readonly signedReleases?: SignedPolicyEnvelope<ReleasesEnvelopePayload> | null | undefined;
  readonly verifiedConfig?: ConfigEnvelopePayload | null | undefined;
  readonly verifiedReleases?: ReleasesEnvelopePayload | null | undefined;
  readonly previousConfigSequence?: number | undefined;
  readonly previousReleasesSequence?: number | undefined;
  readonly mdm?: TightenOnlyMdmOverrides | undefined;
  readonly wallClockMs: number;
}

const CLOCK_SKEW_NOT_BEFORE_GRACE_MS = 24 * 60 * 60 * 1_000;

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(",")}}`;
}

/**
 * Synchronous Ed25519 envelope signing helper (pure Node 26 node:crypto).
 */
export function signPolicyEnvelope<TPayload>(
  payload: TPayload,
  privateKeyPem: string,
  keyId: RootKeyId,
): SignedPolicyEnvelope<TPayload> {
  const canonicalJson = canonicalizeJson(payload);
  const sig = sign(null, Buffer.from(canonicalJson, "utf8"), privateKeyPem);
  return {
    keyId,
    payload,
    canonicalJson,
    signatureBase64: sig.toString("base64"),
  };
}

/**
 * Synchronous Ed25519 envelope verification — identical in PreReadySync (offline, sync)
 * and runtime async refresh. Rejects canonicalization smuggling and bad signatures.
 */
export function verifySignedEnvelope<TPayload>(
  envelope: SignedPolicyEnvelope<TPayload>,
  publicKeyPem: string,
): boolean {
  if (envelope.canonicalJson !== canonicalizeJson(envelope.payload)) {
    return false;
  }
  try {
    return verify(
      null,
      Buffer.from(envelope.canonicalJson, "utf8"),
      publicKeyPem,
      Buffer.from(envelope.signatureBase64, "base64"),
    );
  } catch {
    return false;
  }
}

function isWithinValidityWindow(notBeforeMs: number, notAfterMs: number, wallClockMs: number): boolean {
  // 24h notBefore grace handles mild client RTC lag; notAfter is NEVER relaxed.
  return wallClockMs >= notBeforeMs - CLOCK_SKEW_NOT_BEFORE_GRACE_MS && wallClockMs <= notAfterMs;
}

function parseRuntimePrivilegedDocuments(
  docs: readonly PrivilegedDocumentRule[],
): readonly PrivilegedDocumentRule[] | null {
  if (!Array.isArray(docs) || docs.length > 1) return null;
  if (docs.length === 0) return [];
  const parsed = PrivilegedDocumentRuleSchema.safeParse(docs[0]);
  if (!parsed.success) return null;
  if (
    isPrivilegedStudioDocument(parsed.data.origin, "/auth", [parsed.data]) ||
    isPrivilegedStudioDocument(parsed.data.origin, "/auth/callback", [parsed.data])
  ) {
    return null;
  }
  return [parsed.data];
}

function sanitizeBuiltInPrivilegedDocuments(
  docs: readonly PrivilegedDocumentRule[],
): readonly PrivilegedDocumentRule[] {
  const valid = docs.flatMap((rule) => {
    const parsed = PrivilegedDocumentRuleSchema.safeParse(rule);
    return parsed.success ? [parsed.data] : [];
  });
  return valid.length === 1 ? valid : [];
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
  return createHash("sha256").update(canonicalizeJson(snapshotWithoutDigest)).digest("hex").slice(0, 24);
}

function verifyAndUnwrapEnvelope<TPayload>(
  envelope: SignedPolicyEnvelope<TPayload> | null | undefined,
  trustAnchors: PolicyTrustAnchors | undefined,
  primaryRevoked: boolean,
): TPayload | null {
  if (envelope === null || envelope === undefined || trustAnchors === undefined) {
    return null;
  }
  if (envelope.keyId === "primary" && primaryRevoked) {
    return null;
  }
  const pubKeyPem =
    envelope.keyId === "recovery"
      ? trustAnchors.recoveryRootPublicKeyPem
      : trustAnchors.primaryRootPublicKeyPem;
  return verifySignedEnvelope(envelope, pubKeyPem) ? envelope.payload : null;
}

/**
 * Pure dual-envelope TUF + dual-root Ed25519 + one-way takeover + tighten-only MDM evaluator.
 * Reused identically in PreReadySync (sync, zero-network) and runtime async refresh.
 */
export function evaluatePolicyCore(input: PolicyEvaluationInput): PolicySnapshot {
  const { builtInDefaults, trustAnchors, takeoverCertificate, mdm, wallClockMs } = input;

  // One-way recovery takeover: once recovery root signs a valid takeover cert (or prior state revoked primary),
  // primary root is permanently revoked and can never sign envelopes again.
  let primaryRootRevoked = trustAnchors?.primaryRevokedByTakeover === true;
  if (
    !primaryRootRevoked &&
    takeoverCertificate !== null &&
    takeoverCertificate !== undefined &&
    trustAnchors !== undefined &&
    takeoverCertificate.keyId === "recovery" &&
    takeoverCertificate.payload.action === "revoke_primary_root" &&
    verifySignedEnvelope(takeoverCertificate, trustAnchors.recoveryRootPublicKeyPem)
  ) {
    primaryRootRevoked = true;
  }

  const activeRootKeyId: RootKeyId = primaryRootRevoked ? "recovery" : "primary";

  const candidateConfig =
    input.signedConfig !== undefined
      ? verifyAndUnwrapEnvelope(input.signedConfig, trustAnchors, primaryRootRevoked)
      : (input.verifiedConfig ?? null);

  const candidateReleases =
    input.signedReleases !== undefined
      ? verifyAndUnwrapEnvelope(input.signedReleases, trustAnchors, primaryRootRevoked)
      : (input.verifiedReleases ?? null);

  const configFloor = Math.max(
    builtInDefaults.minBundledConfigSequence,
    input.previousConfigSequence ?? 0,
  );
  const releasesFloor = Math.max(
    builtInDefaults.minBundledReleasesSequence,
    input.previousReleasesSequence ?? 0,
  );

  const parsedRuntimeDocs =
    candidateConfig !== null
      ? parseRuntimePrivilegedDocuments(candidateConfig.privilegedDocuments)
      : null;

  const configValid =
    candidateConfig !== null &&
    parsedRuntimeDocs !== null &&
    candidateConfig.sequence >= configFloor &&
    isWithinValidityWindow(candidateConfig.notBeforeMs, candidateConfig.notAfterMs, wallClockMs);

  const releasesValid =
    candidateReleases !== null &&
    candidateReleases.sequence >= releasesFloor &&
    isWithinValidityWindow(candidateReleases.notBeforeMs, candidateReleases.notAfterMs, wallClockMs);

  const baseDocs = configValid
    ? parsedRuntimeDocs
    : sanitizeBuiltInPrivilegedDocuments(builtInDefaults.privilegedDocuments);
  const privilegedDocuments = tightenPrivilegedDocuments(baseDocs, mdm?.allowedOrigins);

  const disableHardwareAcceleration =
    (configValid ? candidateConfig.disableHardwareAcceleration : false) ||
    mdm?.forceDisableHardwareAcceleration === true;

  const disableAutoUpdates = mdm?.disableAutoUpdates === true;

  const base: Omit<PolicySnapshot, "effectivePolicyDigest"> = {
    activeRootKeyId,
    primaryRootRevoked,
    configSequence: configValid ? candidateConfig.sequence : configFloor,
    releasesSequence: releasesValid ? candidateReleases.sequence : releasesFloor,
    privilegedDocuments,
    disableHardwareAcceleration,
    disableAutoUpdates,
    recommendedMinShellVersion: releasesValid
      ? candidateReleases.recommendedMinShellVersion
      : builtInDefaults.defaultShellVersion,
    requiredMinShellVersion: releasesValid
      ? candidateReleases.requiredMinShellVersion
      : builtInDefaults.defaultShellVersion,
    arm64MigrationEnabled: releasesValid
      ? candidateReleases.arm64MigrationEnabled
      : { darwin: false, win32: false },
    revokedShellVersions: releasesValid ? candidateReleases.revokedShellVersions : [],
    source: configValid && releasesValid ? "verified-envelopes" : "built-in",
  };

  return Object.freeze({
    ...base,
    effectivePolicyDigest: computeDigest(base),
  });
}
