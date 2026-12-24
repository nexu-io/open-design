import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import {
  DistributionManifestSchema,
  isPrivilegedStudioDocument,
  PrivilegedDocumentRuleSchema,
  STUDIO_ORIGIN,
} from "@open-design/bridge-contract";

const bundle = JSON.parse(readFileSync(
  new URL("../../../apps/desktop/distributions/opendesign.json", import.meta.url), "utf8",
));
const studio = { origin: STUDIO_ORIGIN, pathPrefix: "/", excludedPathPrefixes: ["/auth/"] };
const former = {
  origin: "https://open-design.ai", pathPrefix: "/studio/", excludedPathPrefixes: ["/studio/auth/"],
};

it("loads the bundled manifest with no public-site privilege and accepts a clean replacement", () => {
  assert.deepEqual(DistributionManifestSchema.parse(bundle).privilegedDocuments, [studio]);
  for (const privilegedDocuments of [[studio], [studio, former]]) {
    const parsed = DistributionManifestSchema.parse({ ...bundle, privilegedDocuments });
    assert.deepEqual(parsed.privilegedDocuments, [studio]);
  }
  for (const privilegedDocuments of [[former], [studio, studio], [former, studio], [{ ...studio, pathPrefix: "/studio/" }]]) {
    assert.equal(DistributionManifestSchema.safeParse({ ...bundle, privilegedDocuments }).success, false);
  }
});

it("requires the dedicated HTTPS origin even if runtime policy names the public site", () => {
  for (const origin of [
    former.origin, "https://apps.open-design.ai.example.org", "https://apps.open-design.ai:444",
    "https://apps.open-design.ai@open-design.ai", "https://apps.open-design.ai/studio/",
    "http://apps.open-design.ai", "https://uploads.open-design.ai", "null",
  ]) {
    const rule = { ...studio, origin };
    assert.equal(PrivilegedDocumentRuleSchema.safeParse(rule).success, false);
    assert.equal(isPrivilegedStudioDocument(origin, "/studio/canvas", [rule]), false);
    assert.equal(isPrivilegedStudioDocument(origin, "/studio/canvas", [studio]), false);
  }
  for (const path of [
    "/auth",
    "/auth/callback",
    "/AUTH",
    "/AUTH/callback",
    "/Auth",
    "/Auth/login",
    "/%61uth/session",
    "/%41uth/callback",
    "/%41%55%54%48",
    "/auth%2Fcallback",
    "/auth%2flogin",
    "/%2e/auth",
    "/./auth/callback",
    "/canvas/../auth/callback",
    "/%zz",
    "//auth/",
    "/canvas//sub",
    "/\\auth/callback",
    "/auth?code=123",
    "/auth#frag",
    "/auth;jsessionid=1/callback",
    "/auth;v=1/callback",
    "/auth%3bjsessionid=1/callback",
    "/auth%00/callback",
    "/auth%20/callback",
    "/auth%09/callback",
    "/auth\t/callback",
    "/auth\r/callback",
    "/auth\n/callback",
    "/auth /callback",
    "/canvas;param=1",
    "/canvas%00",
    "/canvas%20",
  ]) {
    assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, path, [studio]), false, path);
  }
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/", []), false);
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/", [{ ...studio, excludedPathPrefixes: [] }]), false);
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/canvas", [studio]), true);
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/author", [studio]), true);
});
