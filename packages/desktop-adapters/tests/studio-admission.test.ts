import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { z } from "zod";
import {
  defineCapability,
  DistributionManifestSchema,
  STUDIO_ORIGIN,
  type PrivilegedDocumentRule,
} from "@open-design/bridge-contract";
import {
  authorizeCapabilityCall,
  evaluatePolicyCore,
  signPolicyEnvelope,
  ViewRateLimiter,
} from "@open-design/desktop-core";

const capability = defineCapability({
  name: "host.ping", allowedRoles: ["studio-main"], rateLimitClass: "standard",
  inputSchema: z.strictObject({}), outputSchema: z.boolean(), async handle() { return true; },
});

function admitWith(
  privilegedDocuments: readonly PrivilegedDocumentRule[],
  origin: string,
  pathname: string,
  edgePrivilegeHeader: string | null,
  source: "verified-envelopes" | "built-in" = "verified-envelopes",
) {
  return authorizeCapabilityCall(capability, {
    caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "frame", docGeneration: 1 },
    origin, pathname, edgePrivilegeHeader, accountId: null, workspaceId: null,
    isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "SignedOut", rawInput: {}, monotonicNowMs: 0,
  }, { source, privilegedDocuments, effectivePolicyDigest: "fixture" }, new ViewRateLimiter());
}

it("rejects the shared site's Studio path and all auth/path bypass variants at the core capability boundary", () => {
  const manifest = DistributionManifestSchema.parse(JSON.parse(readFileSync(
    new URL("../../../apps/desktop/distributions/opendesign.json", import.meta.url), "utf8",
  )));
  const admit = (origin: string, pathname: string, header: string | null) =>
    admitWith(manifest.privilegedDocuments, origin, pathname, header);

  assert.equal(admit(STUDIO_ORIGIN, "/canvas", "studio-v1").ok, true);
  for (const [origin, pathname, header] of [
    ["https://open-design.ai", "/studio/canvas", "studio-v1"],
    ["https://apps.open-design.ai.invalid", "/studio/", "studio-v1"],
    [STUDIO_ORIGIN, "/canvas", null],
    [STUDIO_ORIGIN, "/canvas", "studio-v1, studio-v1"],
    [STUDIO_ORIGIN, "/auth", "studio-v1"],
    [STUDIO_ORIGIN, "/auth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/AUTH/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/Auth/login", "studio-v1"],
    [STUDIO_ORIGIN, "/%61uth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/%41uth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/%41%55%54%48", "studio-v1"],
    [STUDIO_ORIGIN, "/auth%2Fcallback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth%2flogin", "studio-v1"],
    [STUDIO_ORIGIN, "/./auth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/canvas/../auth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "//auth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/\\auth/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth?code=123", "studio-v1"],
    [STUDIO_ORIGIN, "/auth#frag", "studio-v1"],
    [STUDIO_ORIGIN, "/auth;jsessionid=1/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth%00/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth%20/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth%09/callback", "studio-v1"],
    [STUDIO_ORIGIN, "/auth\t/callback", "studio-v1"],
  ] as const) {
    const result = admit(origin, pathname, header);
    assert.equal(result.ok, false, `Expected FORBIDDEN for ${origin}${pathname}`);
    if (!result.ok) assert.equal(result.error.code, "FORBIDDEN");
  }
});

it("admits legitimate Studio document paths containing encoded spaces, CJK, ZWJ emoji, and punctuation while blocking double-encoded/Cf auth bypasses", () => {
  const manifest = DistributionManifestSchema.parse(JSON.parse(readFileSync(
    new URL("../../../apps/desktop/distributions/opendesign.json", import.meta.url), "utf8",
  )));
  const admit = (pathname: string) =>
    admitWith(manifest.privilegedDocuments, STUDIO_ORIGIN, pathname, "studio-v1");

  for (const pathname of [
    "/projects/My%20Design",
    "/file/abc123/Design%20System%20v2",
    "/projects/%E8%AE%BE%E8%AE%A1%201",
    "/projects/Hero%20Banner%20(Final)",
    "/projects/50%25-off-banner",
    "/projects/v1%2E0/canvas",
    "/projects/Brand%231",
    "/projects/Why%3F",
    "/projects/A%3BB",
    "/projects/icon-%F0%9F%91%A9%E2%80%8D%F0%9F%8E%A8",
    "/projects/icon-%F0%9F%91%A8%E2%80%8D%F0%9F%91%A9%E2%80%8D%F0%9F%91%A7%E2%80%8D%F0%9F%91%A6",
    "/projects/%E0%A4%95%E0%A5%8D%E2%80%8D%E0%A4%B7",
    "/projects/hello%C2%A0world",
    "/projects/%E8%AE%BE%E8%AE%A1%E3%80%80%E7%A8%BF",
    new URL("https://apps.open-design.ai/projects/My Design").pathname,
    new URL("https://apps.open-design.ai/file/abc123/Design System v2").pathname,
    new URL("https://apps.open-design.ai/projects/设计 1").pathname,
    new URL("https://apps.open-design.ai/projects/50%25-off-banner").pathname,
    new URL("https://apps.open-design.ai/projects/icon-👩‍🎨").pathname,
    new URL("https://apps.open-design.ai/projects/icon-👨‍👩‍👧‍👦").pathname,
  ]) {
    const result = admit(pathname);
    assert.equal(result.ok, true, `Expected admitted for ${pathname}`);
  }

  for (const pathname of [
    "/auth%E2%80%8B/callback",
    "/au%E2%80%8Bth/callback",
    "/%2561uth/callback",
    "/%252e/auth",
    "/auth%252fcallback",
    "/;jsessionid=1/auth/callback",
  ]) {
    const result = admit(pathname);
    assert.equal(result.ok, false, `Expected FORBIDDEN for ${pathname}`);
    if (!result.ok) assert.equal(result.error.code, "FORBIDDEN");
  }
});

it("rejects signed runtime policy configs that try to widen privilegedDocuments beyond Studio origin", () => {
  const manifest = DistributionManifestSchema.parse(JSON.parse(readFileSync(
    new URL("../../../apps/desktop/distributions/opendesign.json", import.meta.url), "utf8",
  )));
  const pair = generateKeyPairSync("ed25519");
  const pub = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const priv = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0);

  for (const [docs, probeOrigin, probePath] of [
    [[{ origin: "https://open-design.ai", pathPrefix: "/studio/", excludedPathPrefixes: ["/studio/auth/"] }], "https://open-design.ai", "/studio/canvas"],
    [[{ origin: "https://evil.example", pathPrefix: "/", excludedPathPrefixes: [] }], "https://evil.example", "/canvas"],
    [[{ origin: STUDIO_ORIGIN, pathPrefix: "/", excludedPathPrefixes: [] }], STUDIO_ORIGIN, "/auth/callback"],
    [[
      { origin: STUDIO_ORIGIN, pathPrefix: "/", excludedPathPrefixes: ["/auth/"] },
      { origin: "https://open-design.ai", pathPrefix: "/studio/", excludedPathPrefixes: ["/studio/auth/"] },
    ], "https://open-design.ai", "/studio/canvas"],
  ] as const) {
    const signedConfig = signPolicyEnvelope({
      sequence: 10,
      notBeforeMs: nowMs - 1_000,
      notAfterMs: nowMs + 86_400_000,
      privilegedDocuments: docs,
      disableHardwareAcceleration: false,
    }, priv, "primary");
    const signedReleases = signPolicyEnvelope({
      sequence: 10,
      notBeforeMs: nowMs - 1_000,
      notAfterMs: nowMs + 86_400_000,
      recommendedMinShellVersion: "1.0.0",
      requiredMinShellVersion: "1.0.0",
      arm64MigrationEnabled: { darwin: false, win32: false },
      revokedShellVersions: [],
    }, priv, "primary");
    const snapshot = evaluatePolicyCore({
      builtInDefaults: {
        privilegedDocuments: manifest.privilegedDocuments,
        minBundledConfigSequence: 1,
        minBundledReleasesSequence: 1,
        defaultShellVersion: "1.0.0",
      },
      trustAnchors: { primaryRootPublicKeyPem: pub, recoveryRootPublicKeyPem: pub },
      signedConfig,
      signedReleases,
      wallClockMs: nowMs,
    });
    assert.equal(snapshot.source, "built-in");
    assert.deepEqual(snapshot.privilegedDocuments, manifest.privilegedDocuments);
    const result = admitWith(snapshot.privilegedDocuments, probeOrigin, probePath, "studio-v1", snapshot.source);
    assert.equal(result.ok, false, `Expected FORBIDDEN for ${probeOrigin}${probePath}`);
    if (!result.ok) assert.equal(result.error.code, "FORBIDDEN");
  }
});
