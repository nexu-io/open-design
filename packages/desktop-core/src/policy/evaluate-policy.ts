import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import {
  PrivilegedDocumentRuleSchema,
  isPrivilegedStudioDocument,
  type PrivilegedDocumentRule,
} from "@open-design/bridge-contract";

export type RootKeyId = "primary" | "recovery";
export type PolicyEnvelopeDomain = "config" | "releases" | "takeover" | "generic";

export interface ConfigEnvelopePayload {
  readonly sequence: number;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  readonly reportDocuments?: readonly string[] | undefined;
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
  readonly reportDocuments?: readonly string[] | undefined;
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
    readonly reportDocuments?: readonly string[];
    readonly minBundledConfigSequence: number;
    readonly minBundledReleasesSequence: number;
    readonly defaultShellVersion: string;
  };
  readonly trustAnchors?: PolicyTrustAnchors | undefined;
  readonly releaseTrustAnchors?: PolicyTrustAnchors | undefined;
  readonly takeoverCertificate?: SignedPolicyEnvelope<RootTakeoverPayload> | null | undefined;
  readonly signedConfig?: SignedPolicyEnvelope<ConfigEnvelopePayload> | null | undefined;
  readonly signedReleases?: SignedPolicyEnvelope<ReleasesEnvelopePayload> | null | undefined;
  /** @deprecated Ignored: unsigned payloads are never accepted by evaluatePolicyCore. */
  readonly verifiedConfig?: ConfigEnvelopePayload | null | undefined;
  /** @deprecated Ignored: unsigned payloads are never accepted by evaluatePolicyCore. */
  readonly verifiedReleases?: ReleasesEnvelopePayload | null | undefined;
  readonly previousConfigSequence?: number | undefined;
  readonly previousReleasesSequence?: number | undefined;
  readonly mdm?: TightenOnlyMdmOverrides | undefined;
  readonly wallClockMs: number;
}

const CLOCK_SKEW_NOT_BEFORE_GRACE_MS = 24 * 60 * 60 * 1_000;
const MAX_ENVELOPE_TTL_MS = 14 * 24 * 60 * 60 * 1_000;
const MAX_CANONICAL_DEPTH = 64;
const MAX_CANONICAL_NODES = 100_000;
const MAX_ENVELOPE_BYTES = 256 * 1024;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const ConfigEnvelopePayloadSchema: z.ZodType<ConfigEnvelopePayload> = z.strictObject({
  sequence: z.number().int().min(1),
  notBeforeMs: z.number().finite(),
  notAfterMs: z.number().finite(),
  reportDocuments: z.array(z.string().max(512)).max(16).optional(),
  privilegedDocuments: z.array(PrivilegedDocumentRuleSchema),
  disableHardwareAcceleration: z.boolean(),
});

const ReleasesEnvelopePayloadSchema: z.ZodType<ReleasesEnvelopePayload> = z.strictObject({
  sequence: z.number().int().min(1),
  notBeforeMs: z.number().finite(),
  notAfterMs: z.number().finite(),
  recommendedMinShellVersion: z.string().min(1).max(64),
  requiredMinShellVersion: z.string().min(1).max(64),
  arm64MigrationEnabled: z.strictObject({
    darwin: z.boolean(),
    win32: z.boolean(),
  }),
  revokedShellVersions: z.array(z.string().min(1).max(64)),
});

const RootTakeoverPayloadSchema: z.ZodType<RootTakeoverPayload> = z.strictObject({
  action: z.literal("revoke_primary_root"),
  minSequence: z.number().int().min(1),
  issuedAtMs: z.number().finite().nonnegative(),
});

function isValidRootKeyId(keyId: unknown): keyId is RootKeyId {
  return keyId === "primary" || keyId === "recovery";
}

function compareUtf16CodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalizeInternal(
  value: unknown,
  depth: number,
  ancestors: Set<object>,
  counter: { nodes: number },
): string {
  if (++counter.nodes > MAX_CANONICAL_NODES) {
    throw new Error("Canonical JSON node limit exceeded");
  }
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new Error("Canonical JSON depth limit exceeded");
  }
  if (value === null || typeof value !== "object") {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? "null" : serialized;
  }
  if (ancestors.has(value)) {
    throw new Error("Cyclic reference in canonical JSON payload");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const parts = value.map((item) =>
        item === undefined || typeof item === "function" || typeof item === "symbol"
          ? "null"
          : canonicalizeInternal(item, depth + 1, ancestors, counter),
      );
      return `[${parts.join(",")}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && typeof v !== "function" && typeof v !== "symbol")
      .sort(([a], [b]) => compareUtf16CodeUnits(a, b));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeInternal(v, depth + 1, ancestors, counter)}`)
      .join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

export function canonicalizeJson(value: unknown): string {
  return canonicalizeInternal(value, 0, new Set<object>(), { nodes: 0 });
}

function inferEnvelopeDomain(payload: unknown): PolicyEnvelopeDomain {
  if (payload !== null && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    if ("privilegedDocuments" in obj || "disableHardwareAcceleration" in obj) {
      return "config";
    }
    if (
      "recommendedMinShellVersion" in obj ||
      "requiredMinShellVersion" in obj ||
      "revokedShellVersions" in obj
    ) {
      return "releases";
    }
    if (obj["action"] === "revoke_primary_root") {
      return "takeover";
    }
  }
  return "generic";
}

function buildSigningPayload(
  domain: PolicyEnvelopeDomain,
  keyId: RootKeyId,
  canonicalJson: string,
): Buffer {
  return Buffer.from(`od-policy-v1:${domain}:${keyId}\n${canonicalJson}`, "utf8");
}

function decodeStrictEd25519Signature(signatureBase64: unknown): Buffer | null {
  if (typeof signatureBase64 !== "string") return null;
  if (signatureBase64.length === 0 || signatureBase64.length % 4 !== 0) return null;
  if (!STRICT_BASE64_RE.test(signatureBase64)) return null;
  const decoded = Buffer.from(signatureBase64, "base64");
  if (decoded.byteLength !== 64) return null;
  if (decoded.toString("base64") !== signatureBase64) return null;
  return decoded;
}

/**
 * Synchronous Ed25519 envelope signing helper (pure Node 26 node:crypto).
 * Binds envelope domain separation and keyId into the signed message.
 */
export function signPolicyEnvelope<TPayload>(
  payload: TPayload,
  privateKeyPem: string,
  keyId: RootKeyId,
  domain?: PolicyEnvelopeDomain,
): SignedPolicyEnvelope<TPayload> {
  if (!isValidRootKeyId(keyId)) {
    throw new Error(`Invalid root keyId: ${String(keyId)}`);
  }
  const canonicalJson = canonicalizeJson(payload);
  const resolvedDomain = domain ?? inferEnvelopeDomain(payload);
  const sig = sign(null, buildSigningPayload(resolvedDomain, keyId, canonicalJson), privateKeyPem);
  return {
    keyId,
    payload,
    canonicalJson,
    signatureBase64: sig.toString("base64"),
  };
}

/**
 * Synchronous Ed25519 envelope verification — identical in PreReadySync (offline, sync)
 * and runtime async refresh. Rejects canonicalization smuggling, unknown keyIds,
 * domain mismatches, malformed Base64, deep/cyclic payloads, and bad signatures.
 */
export function verifySignedEnvelope<TPayload>(
  envelope: SignedPolicyEnvelope<TPayload>,
  publicKeyPem: string,
  expectedDomain?: PolicyEnvelopeDomain,
): boolean {
  try {
    if (envelope === null || typeof envelope !== "object") return false;
    if (!isValidRootKeyId(envelope.keyId)) return false;
    if (typeof publicKeyPem !== "string" || publicKeyPem.trim().length === 0) return false;
    if (
      typeof envelope.canonicalJson !== "string" ||
      Buffer.byteLength(envelope.canonicalJson, "utf8") > MAX_ENVELOPE_BYTES
    ) {
      return false;
    }
    const sigBytes = decodeStrictEd25519Signature(envelope.signatureBase64);
    if (sigBytes === null) return false;

    const computedCanonical = canonicalizeJson(envelope.payload);
    if (envelope.canonicalJson !== computedCanonical) return false;

    const inferredDomain = inferEnvelopeDomain(envelope.payload);
    if (expectedDomain !== undefined && inferredDomain !== expectedDomain) {
      return false;
    }
    const domain = expectedDomain ?? inferredDomain;

    return verify(
      null,
      buildSigningPayload(domain, envelope.keyId, envelope.canonicalJson),
      publicKeyPem,
      sigBytes,
    );
  } catch {
    return false;
  }
}

function isWithinValidityWindow(notBeforeMs: number, notAfterMs: number, wallClockMs: number): boolean {
  if (!Number.isFinite(notBeforeMs) || !Number.isFinite(notAfterMs) || !Number.isFinite(wallClockMs)) {
    return false;
  }
  if (notBeforeMs > notAfterMs) {
    return false;
  }
  if (notAfterMs - notBeforeMs > MAX_ENVELOPE_TTL_MS) {
    return false;
  }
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

function normalizePublicKeyDerHex(pem: string): string | null {
  if (typeof pem !== "string" || pem.trim().length === 0) return null;
  try {
    return createPublicKey(pem).export({ type: "spki", format: "der" }).toString("hex");
  } catch {
    return null;
  }
}

function areAnchorsDisjoint(
  configAnchors: PolicyTrustAnchors | undefined,
  releaseAnchors: PolicyTrustAnchors | undefined,
): boolean {
  if (configAnchors === undefined || releaseAnchors === undefined) return false;
  const rawKeys = [
    configAnchors.primaryRootPublicKeyPem,
    configAnchors.recoveryRootPublicKeyPem,
    releaseAnchors.primaryRootPublicKeyPem,
    releaseAnchors.recoveryRootPublicKeyPem,
  ];
  const derKeys: string[] = [];
  for (const pem of rawKeys) {
    const derHex = normalizePublicKeyDerHex(pem);
    if (derHex === null) return false;
    derKeys.push(derHex);
  }
  return new Set(derKeys).size === 4;
}

function sanitizeFloor(value: number | undefined): number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function verifyAndUnwrapEnvelope<TPayload>(
  envelope: SignedPolicyEnvelope<TPayload> | null | undefined,
  trustAnchors: PolicyTrustAnchors | undefined,
  primaryRevoked: boolean,
  expectedDomain: PolicyEnvelopeDomain,
  schema: z.ZodType<TPayload>,
): TPayload | null {
  if (envelope === null || envelope === undefined || trustAnchors === undefined) {
    return null;
  }
  if (!isValidRootKeyId(envelope.keyId)) {
    return null;
  }
  if (envelope.keyId === "primary" && primaryRevoked) {
    return null;
  }
  const pubKeyPem =
    envelope.keyId === "recovery"
      ? trustAnchors.recoveryRootPublicKeyPem
      : trustAnchors.primaryRootPublicKeyPem;
  if (!verifySignedEnvelope(envelope, pubKeyPem, expectedDomain)) {
    return null;
  }
  const parsed = schema.safeParse(envelope.payload);
  return parsed.success ? parsed.data : null;
}

/**
 * Pure dual-envelope TUF + disjoint role-split Ed25519 + one-way takeover + tighten-only MDM evaluator.
 * Reused identically in PreReadySync (sync, zero-network) and runtime async refresh.
 */
export function evaluatePolicyCore(input: PolicyEvaluationInput): PolicySnapshot {
  const { builtInDefaults, trustAnchors, releaseTrustAnchors, takeoverCertificate, mdm, wallClockMs } = input;

  // One-way recovery takeover: once recovery root signs a valid takeover cert (or prior state revoked primary),
  // primary root is permanently revoked and can never sign envelopes again.
  let primaryRootRevoked =
    trustAnchors?.primaryRevokedByTakeover === true ||
    releaseTrustAnchors?.primaryRevokedByTakeover === true;
  let takeoverMinSequence = 0;

  if (
    takeoverCertificate !== null &&
    takeoverCertificate !== undefined &&
    trustAnchors !== undefined &&
    takeoverCertificate.keyId === "recovery" &&
    verifySignedEnvelope(takeoverCertificate, trustAnchors.recoveryRootPublicKeyPem, "takeover")
  ) {
    const parsedTakeover = RootTakeoverPayloadSchema.safeParse(takeoverCertificate.payload);
    if (parsedTakeover.success) {
      primaryRootRevoked = true;
      takeoverMinSequence = parsedTakeover.data.minSequence;
    }
  }

  const activeRootKeyId: RootKeyId = primaryRootRevoked ? "recovery" : "primary";

  const anchorsDisjoint = areAnchorsDisjoint(trustAnchors, releaseTrustAnchors);

  // Unsigned verifiedConfig / verifiedReleases inputs are intentionally ignored (fail-closed).
  const candidateConfig = anchorsDisjoint
    ? verifyAndUnwrapEnvelope(
        input.signedConfig,
        trustAnchors,
        primaryRootRevoked,
        "config",
        ConfigEnvelopePayloadSchema,
      )
    : null;

  const candidateReleases = anchorsDisjoint
    ? verifyAndUnwrapEnvelope(
        input.signedReleases,
        releaseTrustAnchors,
        primaryRootRevoked,
        "releases",
        ReleasesEnvelopePayloadSchema,
      )
    : null;

  const configFloor = Math.max(
    sanitizeFloor(builtInDefaults.minBundledConfigSequence),
    sanitizeFloor(input.previousConfigSequence),
    takeoverMinSequence,
  );
  const releasesFloor = Math.max(
    sanitizeFloor(builtInDefaults.minBundledReleasesSequence),
    sanitizeFloor(input.previousReleasesSequence),
    takeoverMinSequence,
  );

  const builtInOrigins = new Set(builtInDefaults.privilegedDocuments.map((rule) => rule.origin));
  const parsedRuntimeDocs =
    candidateConfig !== null
      ? parseRuntimePrivilegedDocuments(candidateConfig.privilegedDocuments)
      : null;

  const configValid =
    candidateConfig !== null &&
    parsedRuntimeDocs !== null &&
    parsedRuntimeDocs.every((rule) => builtInOrigins.has(rule.origin)) &&
    candidateConfig.sequence >= configFloor &&
    isWithinValidityWindow(candidateConfig.notBeforeMs, candidateConfig.notAfterMs, wallClockMs);

  const releasesValid =
    candidateReleases !== null &&
    candidateReleases.sequence >= releasesFloor &&
    isWithinValidityWindow(candidateReleases.notBeforeMs, candidateReleases.notAfterMs, wallClockMs);

  // Atomic pair semantics: both config and releases must validate together, else fall back cleanly to built-in.
  const pairValid = configValid && releasesValid;

  const baseDocs = pairValid
    ? parsedRuntimeDocs
    : sanitizeBuiltInPrivilegedDocuments(builtInDefaults.privilegedDocuments);
  const privilegedDocuments = tightenPrivilegedDocuments(baseDocs, mdm?.allowedOrigins);

  // Exact work pages only. Never extend the generic Studio privilege set.
  const reportDocuments = pairValid ? candidateConfig.reportDocuments?.filter(href =>
    (href === "https://apps.open-design.ai/media" || href === "https://open-design.ai/studio/media") &&
    builtInDefaults.reportDocuments?.includes(href) &&
    (mdm?.allowedOrigins === undefined || mdm.allowedOrigins.includes(new URL(href).origin))
  ) : undefined;

  const disableHardwareAcceleration =
    (pairValid ? candidateConfig.disableHardwareAcceleration : false) ||
    mdm?.forceDisableHardwareAcceleration === true;

  const disableAutoUpdates = mdm?.disableAutoUpdates === true;

  const base: Omit<PolicySnapshot, "effectivePolicyDigest"> = {
    activeRootKeyId,
    primaryRootRevoked,
    configSequence: pairValid ? candidateConfig.sequence : configFloor,
    releasesSequence: pairValid ? candidateReleases.sequence : releasesFloor,
    privilegedDocuments,
    ...(reportDocuments ? { reportDocuments: Object.freeze(reportDocuments) } : {}),
    disableHardwareAcceleration,
    disableAutoUpdates,
    recommendedMinShellVersion: pairValid
      ? candidateReleases.recommendedMinShellVersion
      : builtInDefaults.defaultShellVersion,
    requiredMinShellVersion: pairValid
      ? candidateReleases.requiredMinShellVersion
      : builtInDefaults.defaultShellVersion,
    arm64MigrationEnabled: pairValid
      ? candidateReleases.arm64MigrationEnabled
      : { darwin: false, win32: false },
    revokedShellVersions: pairValid ? candidateReleases.revokedShellVersions : [],
    source: pairValid ? "verified-envelopes" : "built-in",
  };

  return Object.freeze({
    ...base,
    effectivePolicyDigest: computeDigest(base),
  });
}
