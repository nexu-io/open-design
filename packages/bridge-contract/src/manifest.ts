import { z } from "zod";

export interface PrivilegedDocumentRule {
  readonly origin: string;
  readonly pathPrefix: string;
  readonly excludedPathPrefixes: readonly string[];
}

export interface SigningAnchorConfig {
  readonly appleTeamId: string;
  readonly winPublisher: string;
  readonly rootPublicKeys: {
    readonly primary: string;
    readonly recovery: string;
  };
}

/**
 * Single-source DistributionManifest for P1 (`apps/desktop/distributions/opendesign.json`).
 * Zero dead Day-1 slots: no openPort, no releases.json delegations, no trayResident/globalShortcuts/od-static.
 */
export interface DistributionManifest {
  readonly localAgentEnabled?: boolean | undefined;
  readonly distributionId: string;
  readonly productName: string;
  readonly appId: string;
  readonly nsisGuid: string;
  readonly minReleaseVersion: string;
  readonly protocols: readonly string[];
  readonly privilegedDocuments: readonly PrivilegedDocumentRule[];
  readonly storageOrigins: readonly string[];
  readonly signing: SigningAnchorConfig;
}

const httpsOriginSchema = z
  .string()
  .url()
  .refine((value) => value.startsWith("https://") && URL.parse(value)?.origin === value, "Origin must use https://");

export const STUDIO_ORIGIN: "https://apps.open-design.ai" = "https://apps.open-design.ai";

export const PrivilegedDocumentRuleSchema: z.ZodType<PrivilegedDocumentRule> = z.strictObject({
  origin: z.literal(STUDIO_ORIGIN),
  pathPrefix: z.literal("/"),
  excludedPathPrefixes: z.array(z.string().startsWith("/")).refine((paths) => paths.includes("/auth/")),
});

// Only the original two-entry bundle has a migration path. Discard its obsolete
// public-site rule before it reaches policy evaluation, even on an offline boot.
const oldPublicSiteRule = z.strictObject({
  origin: z.literal("https://open-design.ai"),
  pathPrefix: z.literal("/studio/"),
  excludedPathPrefixes: z.tuple([z.literal("/studio/auth/")]),
});
const bundledDocuments = z.union([
  z.tuple([PrivilegedDocumentRuleSchema]),
  z.tuple([PrivilegedDocumentRuleSchema, oldPublicSiteRule]).transform(([studio]) => [studio]),
]);

const FORBIDDEN_RAW_PATH_RE = /[\\?#\u0000-\u0020\u007f-\u009f\p{Zl}\p{Zp}]|%(?:2f|5c)/iu;
const FORBIDDEN_DECODED_PATH_RE = /[\\\p{Cc}\p{Zl}\p{Zp}]/u;
const PERCENT_RUN_RE = /(?:%[0-9a-f]{2})+/giu;

function decodePercentRunsOnce(value: string): string {
  return value.replace(PERCENT_RUN_RE, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

function canonicalizeSegment(segment: string): string {
  const withoutParams = segment.replace(/[;?#].*$/u, "");
  return withoutParams.replace(/\p{Cf}+/gu, "").replace(/^\s+|\s+$/gu, "").toLowerCase();
}

function matchesExcludedPrefix(candidatePath: string, excludedPrefixes: readonly string[]): boolean {
  return excludedPrefixes.some((prefix) => {
    const normalizedPrefix = prefix.toLowerCase();
    const base = normalizedPrefix.endsWith("/") ? normalizedPrefix.slice(0, -1) : normalizedPrefix;
    return (
      candidatePath.startsWith(normalizedPrefix) ||
      candidatePath === base ||
      candidatePath.startsWith(`${base}/`)
    );
  });
}

function isDecodedPathAllowed(
  decodedPath: string,
  excludedPrefixes: readonly string[],
): boolean {
  if (
    !decodedPath.startsWith("/") ||
    decodedPath.includes("//") ||
    FORBIDDEN_DECODED_PATH_RE.test(decodedPath)
  ) {
    return false;
  }
  const rawSegments = decodedPath.split("/").slice(1);
  if (rawSegments.some((part) => part === "." || part === "..")) return false;

  const canonicalSegments = rawSegments.map(canonicalizeSegment);
  if (canonicalSegments.some((part) => part === "." || part === "..")) return false;

  const lowerPath = decodedPath.toLowerCase();
  const canonicalPath = `/${canonicalSegments.join("/")}`;
  const compactCanonicalPath = `/${canonicalSegments.filter(Boolean).join("/")}`;
  return !(
    matchesExcludedPrefix(lowerPath, excludedPrefixes) ||
    matchesExcludedPrefix(canonicalPath, excludedPrefixes) ||
    matchesExcludedPrefix(compactCanonicalPath, excludedPrefixes)
  );
}

/** Apply the same ceiling when runtime policy replaces the built-in defaults. */
export function isPrivilegedStudioDocument(
  origin: string,
  pathname: string,
  rules: readonly PrivilegedDocumentRule[],
): boolean {
  if (origin !== STUDIO_ORIGIN || !pathname.startsWith("/") || pathname.includes("//")) return false;
  if (FORBIDDEN_RAW_PATH_RE.test(pathname)) return false;
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (rules.length !== 1) return false;
  const rule = PrivilegedDocumentRuleSchema.safeParse(rules[0]);
  if (!rule.success) return false;
  const excludedPrefixes = rule.data.excludedPathPrefixes;

  let candidate = path;
  for (let pass = 0; pass < 4; pass += 1) {
    if (!isDecodedPathAllowed(candidate, excludedPrefixes)) return false;
    const next = decodePercentRunsOnce(candidate);
    if (next === candidate) return true;
    candidate = next;
  }
  return false;
}

export const DistributionManifestSchema: z.ZodType<DistributionManifest> = z.strictObject({
  localAgentEnabled: z.boolean().optional(),
  distributionId: z.string().regex(/^[a-z0-9-]+$/),
  productName: z.string().min(1).max(64),
  appId: z.string().regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/),
  nsisGuid: z.string().uuid(),
  minReleaseVersion: z
    .string()
    .regex(/^[1-9]\d*\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "Unified shell version must be >= 1.0.0"),
  protocols: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*$/)).min(1),
  privilegedDocuments: bundledDocuments,
  storageOrigins: z.array(httpsOriginSchema).min(1),
  signing: z.strictObject({
    appleTeamId: z.string().regex(/^[A-Z0-9]{10}$/),
    winPublisher: z.string().min(1),
    rootPublicKeys: z.strictObject({
      primary: z.string().min(32),
      recovery: z.string().min(32),
    }),
  }),
});
