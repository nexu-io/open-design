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
  .refine((value) => value.startsWith("https://"), "Origin must use https://");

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

const FORBIDDEN_RAW_PATH_RE = /[\\?#;\u0000-\u0020\u007f-\u009f\s]|%(?:25|2e|2f|5c)/iu;
const FORBIDDEN_DECODED_PATH_RE = /[\\?#;%\u0000-\u0020\u007f-\u009f\s\u200b-\u200f\u2028-\u202f\ufeff]/u;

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
  if (!path.startsWith("/") || path.includes("//") || FORBIDDEN_DECODED_PATH_RE.test(path)) {
    return false;
  }
  if (path.split("/").some((part) => part === "." || part === "..")) return false;
  if (rules.length !== 1) return false;
  const rule = PrivilegedDocumentRuleSchema.safeParse(rules[0]);
  if (!rule.success) return false;
  const normalizedPath = path.toLowerCase();
  return !rule.data.excludedPathPrefixes.some((prefix) => {
    const normalizedPrefix = prefix.toLowerCase();
    const base = normalizedPrefix.endsWith("/") ? normalizedPrefix.slice(0, -1) : normalizedPrefix;
    return (
      normalizedPath.startsWith(normalizedPrefix) ||
      normalizedPath === base ||
      normalizedPath.startsWith(`${base}/`)
    );
  });
}

export const DistributionManifestSchema: z.ZodType<DistributionManifest> = z.strictObject({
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
