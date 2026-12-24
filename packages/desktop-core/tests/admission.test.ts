import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { it } from "node:test";
import { z } from "zod";
import { defineCapability } from "@open-design/bridge-contract";
import * as core from "@open-design/desktop-core";

const origin = "https://apps.open-design.ai";
const privilegedDocuments = [{ origin, pathPrefix: "/", excludedPathPrefixes: ["/auth/"] }];
const policy = { source: "verified-envelopes" as const, privilegedDocuments, effectivePolicyDigest: "digest" };
const frame = { kind: "web-frame", viewRole: "studio-main", frameToken: "frame", docGeneration: 1 } as const;
const envelope = {
  caller: frame, origin, pathname: "/", edgePrivilegeHeader: "studio-v1", accountId: null,
  workspaceId: null, isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "SignedOut" as const, rawInput: { text: "ok" }, monotonicNowMs: 1,
};
const make = () => defineCapability<{text:string}, string, core.AuthorizedCall<{text:string}>>({
  name: "test.echo", allowedRoles: ["studio-main", "recovery-workbench"], rateLimitClass: "standard",
  inputSchema: z.strictObject({text:z.string()}), outputSchema: z.string(),
  async handle(call) { return call.input.text; },
}, core.consumeAuthorizedCall);
const cap = make();
const admit = (raw: core.RawInvocationEnvelope) => core.authorizeCapabilityCall(cap, raw, policy, new core.ViewRateLimiter());

it("only admits eligible web frames with both privilege signals", () => {
  for (const caller of [{kind:"local-agent",agentId:"a"}, {kind:"cloud-runner",runnerId:"c"},
    {...frame, viewRole:"recovery-workbench"}] as const) {
    assert.equal(admit({...envelope, caller}).ok, false);
  }
  assert.equal(admit({...envelope, edgePrivilegeHeader:null}).ok, false);
});
it("rejects ambiguous paths and treats exclusions as segment prefixes", () => {
  for (const pathname of ["/auth", "/AUTH/log", "//auth", "/./auth", "/x/../auth", "/%61uth", "/%2561uth", "/%25252561uth", "/projects/100%", "/a\\b"]) {
    assert.equal(admit({...envelope, pathname}).ok, false, pathname);
  }
  assert.equal(admit({...envelope, pathname:"/author"}).ok, true);
  const literalPercentPath = new URL("/projects/" + encodeURIComponent("完成度 100%"), origin).pathname;
  assert.equal(admit({...envelope, pathname: literalPercentPath}).ok, true, literalPercentPath);
});
it("consumes an immutable call once and only at its original capability", async () => {
  const result = admit(envelope);
  assert.ok(result.ok);
  assert.ok(Object.isFrozen(result.call) && Object.isFrozen(result.call.input) && Object.isFrozen(result.call.ctx));
  await assert.rejects(() => cap.handle({...result.call}));
  await assert.rejects(() => make().handle(result.call));
  assert.equal(await cap.handle(result.call), "ok");
  await assert.rejects(() => cap.handle(result.call));
});
it("does not reset a rate window on invalid or backward timestamps", () => {
  const l = new core.ViewRateLimiter();
  const tryAt = (t: number) => l.checkAndRecord("v", "external-navigation", t);
  assert.deepEqual([10,11,NaN,Infinity,9,12,5011].map(tryAt), [true,true,false,false,false,false,true]);
});

function pair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { priv: privateKey.export({type:"pkcs8",format:"pem"}).toString(), pub: publicKey.export({type:"spki",format:"pem"}).toString() };
}
const a = pair(), b = pair(), c = pair(), d = pair();
const builtInDefaults = { privilegedDocuments, minBundledConfigSequence:1, minBundledReleasesSequence:1, defaultShellVersion:"1.0.0" };
const validity = {sequence:2, notBeforeMs:10, notAfterMs:100};
const config = {...validity, privilegedDocuments, disableHardwareAcceleration:true};
const release = {...validity, recommendedMinShellVersion:"1.0.1",requiredMinShellVersion:"1.0.0",
  arm64MigrationEnabled:{darwin:true,win32:false}, revokedShellVersions:[]};
const args = {
  builtInDefaults, wallClockMs:50,
  trustAnchors:{primaryRootPublicKeyPem:a.pub,recoveryRootPublicKeyPem:b.pub},
  releaseTrustAnchors:{primaryRootPublicKeyPem:c.pub,recoveryRootPublicKeyPem:d.pub},
  signedConfig:core.signPolicyEnvelope(config, a.priv,"primary"),
  signedReleases:core.signPolicyEnvelope(release, c.priv,"primary"),
};
it("requires disjoint signing roles and protects the key ID and payload type", () => {
  assert.equal(core.evaluatePolicyCore(args).source,"verified-envelopes");
  assert.equal(core.verifySignedEnvelope({...args.signedConfig,keyId:"recovery"},a.pub),false);
  assert.equal(core.verifySignedEnvelope({...args.signedConfig,signatureBase64:args.signedConfig.signatureBase64+"!"},a.pub),false);
  assert.equal(core.evaluatePolicyCore({...args,releaseTrustAnchors:args.trustAnchors,
    signedReleases:core.signPolicyEnvelope(release,a.priv,"primary")}).source,"built-in");
  const crlfAnchors = {
    primaryRootPublicKeyPem: a.pub.replaceAll("\n", "\r\n"),
    recoveryRootPublicKeyPem: b.pub.replaceAll("\n", "\r\n"),
  };
  assert.equal(core.evaluatePolicyCore({...args,releaseTrustAnchors:crlfAnchors,
    signedReleases:core.signPolicyEnvelope(release,a.priv,"primary")}).source,"built-in");
  const swapped = {...args,signedConfig:args.signedReleases,mdm:{allowedOrigins:[origin]}};
  assert.equal(core.evaluatePolicyCore(swapped as unknown as core.PolicyEvaluationInput).source,"built-in");
  const bothSwapped = core.evaluatePolicyCore({...args,signedConfig:args.signedReleases,signedReleases:args.signedConfig} as unknown as core.PolicyEvaluationInput);
  assert.equal(bothSwapped.source,"built-in");
  assert.ok(Array.isArray(bothSwapped.privilegedDocuments) && Array.isArray(bothSwapped.revokedShellVersions));
});
it("rejects unsigned, partial, malformed and excessively long policy pairs atomically", () => {
  const bypass = {builtInDefaults,wallClockMs:50,verifiedConfig:config,verifiedReleases:release};
  assert.equal(core.evaluatePolicyCore(bypass).source,"built-in");
  for (const patch of [{notBeforeMs:101}, {notAfterMs:2e9}, {sequence:2.5}, {privilegedDocuments:[{...privilegedDocuments[0],origin:"https://other.test"}]}]) {
    const result = core.evaluatePolicyCore({...args,signedConfig:core.signPolicyEnvelope({...config,...patch},a.priv,"primary")});
    assert.equal(result.source,"built-in");
    assert.equal(result.arm64MigrationEnabled.darwin,false);
  }
  const partial = core.evaluatePolicyCore({...args,signedReleases:null,previousConfigSequence:NaN});
  assert.equal(partial.disableHardwareAcceleration,false);
  assert.equal(partial.configSequence,1);
  assert.equal(core.evaluatePolicyCore({...args,previousConfigSequence:NaN,previousReleasesSequence:NaN}).source,"verified-envelopes");
});
it("rejects unknown revoked key IDs and carries takeover floors through fallback", () => {
  const takeoverCertificate = core.signPolicyEnvelope({action:"revoke_primary_root" as const,minSequence:9,issuedAtMs:40},b.priv,"recovery");
  const r = core.evaluatePolicyCore({...args,takeoverCertificate,
    signedConfig:core.signPolicyEnvelope(config,b.priv,"recovery"),signedReleases:core.signPolicyEnvelope(release,d.priv,"recovery")});
  assert.deepEqual([r.primaryRootRevoked,r.source,r.configSequence,r.releasesSequence],[true,"built-in",9,9]);
  const bad = {...args,trustAnchors:{...args.trustAnchors,primaryRevokedByTakeover:true},
    signedConfig:{...args.signedConfig,keyId:"other"},signedReleases:{...args.signedReleases,keyId:"other"}};
  assert.equal(core.evaluatePolicyCore(bad as core.PolicyEvaluationInput).source,"built-in");
});
it("canonicalizes in UTF-16 order and safely rejects cyclic envelopes", () => {
  assert.equal(core.canonicalizeJson({a:1,_c:3,B:[undefined]}),'{"B":[null],"_c":3,"a":1}');
  const cyclic: unknown[] = []; cyclic.push(cyclic);
  assert.equal(core.verifySignedEnvelope({...args.signedConfig,payload:cyclic},a.pub),false);
  let deep: Record<string, unknown> = { ok: true };
  for (let i = 0; i < 200; i += 1) deep = { child: deep };
  assert.equal(core.verifySignedEnvelope({...args.signedConfig,payload:deep},a.pub),false);
});
