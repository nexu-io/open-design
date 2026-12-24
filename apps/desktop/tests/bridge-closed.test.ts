import assert from "node:assert/strict";
import { it } from "node:test";
import { createHostInfoCapability } from "../dist/capabilities.js";
import { CapabilityIpcTransport } from "../dist/ipc-transport.js";
import { loadDistributionManifest } from "../dist/main.js";
import { localPolicy } from "../dist/startup.js";

const manifest = loadDistributionManifest();
const fallback = localPolicy(manifest);
// Synthetic host facts for in-memory dispatch only. Neither Studio site owns such a view.
const policy = { ...fallback, source: "verified-envelopes" as const };
const request = {
  caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "test", docGeneration: 1 },
  origin: "https://apps.open-design.ai", pathname: "/", edgePrivilegeHeader: "studio-v1",
  isMainFrame: true, isPrivilegedView: true, safeMode: false, sessionPhase: "SignedOut",
  accountId: null, workspaceId: null, rawInput: {}, monotonicNowMs: 1,
} as const;

it("reports only the shell version and features actually provided by the host", async () => {
  const transport = new CapabilityIpcTransport();
  transport.register(createHostInfoCapability(manifest, () => false, async () => "2.3.4-beta.5"));
  assert.deepEqual(transport.exportManifest().capabilities, [{
    name: "host.info", allowedRoles: ["studio-main"], rateLimitClass: "standard", requiresHitl: false,
  }]);
  const result = await transport.dispatch("host.info", request, policy);
  assert.ok(result.ok);
  assert.equal(result.data.shellVersion, "2.3.4-beta.5");
  assert.deepEqual(result.data.features, []);
});

it("denies untrusted callers and fallback policies before reading host information", async () => {
  const transport = new CapabilityIpcTransport();
  let reads = 0;
  transport.register(createHostInfoCapability(manifest, () => false, async () => { reads++; return "1"; }));
  for (const change of [
    { origin: "https://open-design.ai", pathname: "/studio/" },
    { isPrivilegedView: false }, { isPrivilegedView: false, pathname: "/share/game/1" },
    { isMainFrame: false }, { origin: "https://other.invalid" },
    { caller: { ...request.caller, viewRole: "recovery-workbench" } },
    { safeMode: true }, { edgePrivilegeHeader: null },
    { isMainFrame: undefined }, { isPrivilegedView: undefined }, { safeMode: undefined },
  ]) {
    const result = await transport.dispatch("host.info", { ...request, ...change }, policy);
    assert.ok(!result.ok && result.error.code === "FORBIDDEN", JSON.stringify(change));
  }
  for (const [name, snapshot] of [
    ["host.info", fallback], ["host.info", { ...policy, source: undefined }], ["unregistered", policy],
  ]) {
    const result = await transport.dispatch(name, request, snapshot);
    assert.ok(!result.ok && result.error.code === "FORBIDDEN");
  }
  for (const sessionPhase of ["Draining", "Switching", "Hydrating", undefined]) {
    for (const accountId of [null, "active"]) {
      const result = await transport.dispatch("host.info", { ...request, sessionPhase, accountId }, policy);
      assert.ok(!result.ok && result.error.code === "LIFECYCLE_CANCELLED");
      assert.equal(result.error.subcode, "account_switching");
    }
  }
  assert.equal(reads, 0);
});
