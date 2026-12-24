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
  .refine((value) => value.startsWith("https://") && URL.parse(value)?.origin === value, "Origin must use https://");

export const PrivilegedDocumentRuleSchema: z.ZodType<PrivilegedDocumentRule> = z.strictObject({
  origin: httpsOriginSchema,
  pathPrefix: z.literal("/"),
  excludedPathPrefixes: z.array(z.string().startsWith("/")),
});

export const DistributionManifestSchema: z.ZodType<DistributionManifest> = z.strictObject({
  distributionId: z.string().regex(/^[a-z0-9-]+$/),
  productName: z.string().min(1).max(64),
  appId: z.string().regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/),
  nsisGuid: z.string().uuid(),
  minReleaseVersion: z
    .string()
    .regex(/^[1-9]\d*\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "Unified shell version must be >= 1.0.0"),
  protocols: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*$/)).min(1),
  privilegedDocuments: z.array(PrivilegedDocumentRuleSchema).min(1),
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
