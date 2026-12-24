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
    "/auth%C2%A0/callback",
    "/auth%E2%80%8B/callback",
    "/au%E2%80%8Bth/callback",
    "/%2561uth/callback",
    "/%2541uth/callback",
    "/%252e/auth",
    "/canvas/%252e%252e/auth",
    "/auth%252fcallback",
    "/auth%253bjsessionid=1/callback",
    "/auth%2500/callback",
    "/%2561uth/50%25-off",
    "/.%20/auth",
    "/.%3B/auth",
    "/;jsessionid=1/auth/callback",
    "/canvas%00",
  ]) {
    assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, path, [studio]), false, path);
  }
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/", []), false);
  assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, "/", [{ ...studio, excludedPathPrefixes: [] }]), false);
  for (const allowedPath of [
    "/canvas",
    "/author",
    "/canvas%20",
    "/canvas;param=1",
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
    "/projects/design-caf%C3%A9",
    new URL("https://apps.open-design.ai/projects/My Design").pathname,
    new URL("https://apps.open-design.ai/projects/设计 1").pathname,
    new URL("https://apps.open-design.ai/projects/icon-👩‍🎨").pathname,
  ]) {
    assert.equal(isPrivilegedStudioDocument(STUDIO_ORIGIN, allowedPath, [studio]), true, allowedPath);
  }
});
