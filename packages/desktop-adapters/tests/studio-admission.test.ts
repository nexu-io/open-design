import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { z } from "zod";
import { defineCapability, DistributionManifestSchema, STUDIO_ORIGIN } from "@open-design/bridge-contract";
import { authorizeCapabilityCall, ViewRateLimiter } from "@open-design/desktop-core";

it("rejects the shared site's Studio path with a valid header at the core capability boundary", () => {
  const manifest = DistributionManifestSchema.parse(JSON.parse(readFileSync(
    new URL("../../../apps/desktop/distributions/opendesign.json", import.meta.url), "utf8",
  )));
  const capability = defineCapability({
    name: "host.ping", allowedRoles: ["studio-main"], rateLimitClass: "standard",
    inputSchema: z.strictObject({}), outputSchema: z.boolean(), async handle() { return true; },
  });
  function admit(origin: string, pathname: string, edgePrivilegeHeader: string | null) {
    return authorizeCapabilityCall(capability, {
      caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "frame", docGeneration: 1 },
      origin, pathname, edgePrivilegeHeader, accountId: null, workspaceId: null,
      isDrainingAccount: false, rawInput: {}, monotonicNowMs: 0,
    }, { privilegedDocuments: manifest.privilegedDocuments, effectivePolicyDigest: "fixture" }, new ViewRateLimiter());
  }
  assert.equal(admit(STUDIO_ORIGIN, "/canvas", "studio-v1").ok, true);
  for (const result of [
    admit("https://open-design.ai", "/studio/canvas", "studio-v1"),
    admit("https://apps.open-design.ai.invalid", "/studio/", "studio-v1"),
    admit(STUDIO_ORIGIN, "/auth/callback", "studio-v1"),
    admit(STUDIO_ORIGIN, "/canvas", null),
    admit(STUDIO_ORIGIN, "/canvas", "studio-v1, studio-v1"),
  ]) {
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "FORBIDDEN");
  }
});
