import { createPublicKey } from "node:crypto";
import { z } from "zod";
import { JOB_REPORT_DOCUMENTS, STUDIO_ORIGIN } from "@open-design/bridge-contract";
import { source as updater } from "./update-source.js";
import type { ReportSource } from "./report-policy.js";

const role = z.strictObject({
  primaryRootPublicKeyPem: z.string(),
  recoveryRootPublicKeyPem: z.string(),
});
const pins = z.strictObject({
  config: role,
  releases: role,
  minBundledConfigSequence: z.int().positive(),
  minBundledReleasesSequence: z.int().positive(),
  allowPublicStudio: z.boolean(),
});

// Build inputs only. Keep the updater's generic signing role, sequence
// checkpoint and URL tree separate, even on the same download host.
export function reportSourceFromPins(input: unknown, version: string): ReportSource | null {
  const parsed = pins.safeParse(input);
  if (!parsed.success || !version || ["1.0.0-beta.999", "1.0.0-beta.1000"].includes(version)) return null;
  const { config, releases, minBundledConfigSequence, minBundledReleasesSequence, allowPublicStudio } = parsed.data;
  try {
    const identities = new Set<string>();
    for (const pem of [...Object.values(config), ...Object.values(releases), updater.publicKeyPem]) {
      const key = createPublicKey(pem);
      const canonical = key.export({ type: "spki", format: "pem" }).toString();
      if (key.asymmetricKeyType !== "ed25519" || pem.replaceAll("\r\n", "\n").trim() !== canonical.trim()) return null;
      identities.add(canonical);
    }
    if (identities.size !== 5) return null;
  } catch {
    console.warn("Invalid desktop job trust configuration.");
    return null;
  }
  return {
    endpoint: "https://desktop-updates.open-design.ai/jobs/v1/policy.json",
    trustAnchors: config,
    releaseTrustAnchors: releases,
    builtInDefaults: {
      defaultShellVersion: version, minBundledConfigSequence, minBundledReleasesSequence,
      privilegedDocuments: [],
      reportDocuments: JOB_REPORT_DOCUMENTS.filter(url => allowPublicStudio || new URL(url).origin === STUDIO_ORIGIN),
    },
  };
}
