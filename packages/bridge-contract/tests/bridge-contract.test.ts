import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
  BRAKE_EXCLUDED_SUBCODES,
  CanonicalErrorSchema,
  DistributionManifestSchema,
  DraftStatusSchema,
  ERROR_CATALOG,
  ERROR_FAMILIES,
  HostInfoSchema,
  JobRecordSchema,
  WELL_KNOWN_SUBCODES,
  containsBinaryPayload,
  createCanonicalError,
  defineCapability,
  exportCapabilitiesManifest,
  isExcludedFromBrakeDenominator,
} from "@open-design/bridge-contract";

describe("@open-design/bridge-contract", () => {
  it("defines exactly 10 orthogonal error families with en/zh copy and 7 WellKnownSubcodes", () => {
    assert.equal(ERROR_FAMILIES.length, 10);
    assert.equal(WELL_KNOWN_SUBCODES.length, 7);
    assert.deepEqual([...BRAKE_EXCLUDED_SUBCODES], ["user_cancelled", "network_offline"]);

    for (const family of ERROR_FAMILIES) {
      const entry = ERROR_CATALOG[family];
      assert.equal(entry.code, family);
      assert.ok(entry.messages.en.length > 0);
      assert.ok(entry.messages.zh.length > 0);
    }

    assert.equal(isExcludedFromBrakeDenominator("user_cancelled"), true);
    assert.equal(isExcludedFromBrakeDenominator("network_offline"), true);
    assert.equal(isExcludedFromBrakeDenominator("clock_skew"), false);
    assert.equal(isExcludedFromBrakeDenominator("storage_corrupt"), false);

    const err = createCanonicalError("CONFLICT", "inc_12345678", "active_cloud_job");
    assert.equal(CanonicalErrorSchema.parse(err).subcode, "active_cloud_job");
  });

  it("enforces closed HostInfo contract without dataDir or logDir leaks", () => {
    const valid = HostInfoSchema.parse({
      appId: "io.open-design.desktop",
      shellVersion: "1.0.0",
      bridgeLevel: 1,
      platform: "darwin",
      arch: "arm64",
      features: ["jobs.v1"],
      safeMode: false,
    });
    assert.equal(valid.appId, "io.open-design.desktop");

    assert.throws(() =>
      HostInfoSchema.parse({
        ...valid,
        dataDir: "/Users/alice/Library/Application Support/Open Design",
      }),
    );
  });

  it("supports first-class NEEDS_RESOLUTION on jobs.v1 and rejects binary JSON control payloads", () => {
    const job = JobRecordSchema.parse({
      jobId: "job_1",
      idempotencyKey: "idem_12345678",
      kind: "h3.render",
      state: "NEEDS_RESOLUTION",
      seq: 4,
      resolution: {
        reason: "active_cloud_job",
        localArtifactRetained: true,
        retentionExpiresAtMs: Date.now() + 7 * 86_400_000,
      },
    });
    assert.equal(job.state, "NEEDS_RESOLUTION");
    assert.equal(containsBinaryPayload({ nested: new Uint8Array([1, 2, 3]) }), true);
    assert.equal(containsBinaryPayload({ ok: true, count: 3 }), false);
  });

  it("validates DistributionManifest and emits deterministic capabilities-manifest.json", () => {
    const manifest = DistributionManifestSchema.parse({
      distributionId: "opendesign-unified",
      productName: "Open Design",
      appId: "io.open-design.desktop",
      nsisGuid: "11111111-2222-4333-8444-555555555555",
      minReleaseVersion: "1.0.0",
      protocols: ["od", "opendesign", "openmotion"],
      privilegedDocuments: [
        {
          origin: "https://apps.open-design.ai",
          pathPrefix: "/",
          excludedPathPrefixes: ["/auth/"],
        },
      ],
      storageOrigins: ["https://uploads.open-design.ai"],
      signing: {
        appleTeamId: "236R69AWW2",
        winPublisher: "CN=Open Design Inc.",
        rootPublicKeys: {
          primary: "ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          recovery: "ed25519:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        },
      },
    });
    assert.equal(manifest.appId, "io.open-design.desktop");

    const pingCap = defineCapability({
      name: "host.ping",
      allowedRoles: ["studio-main"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ nonce: z.string() }),
      outputSchema: z.strictObject({ pong: z.string() }),
      async handle({ input }) {
        return { pong: input.nonce };
      },
    }, () => false);
    const emitted = exportCapabilitiesManifest([pingCap]);
    assert.equal(emitted.schemaVersion, 1);
    assert.equal(emitted.capabilities[0]?.name, "host.ping");
  });
});

it("accepts only a bounded draft state with no page content", () => {
  assert.ok(DraftStatusSchema.safeParse({ state: "saved", revision: 0, localOnly: true }).success);
  for (const value of [null, {}, { state: "saved" }, { state: "clean", revision: 0 }, { state: "saved", revision: -1 },
    { state: "saved", revision: 0.5 }, { state: "saved", revision: 0, localOnly: false }, { state: "saved", revision: 0, text: "x" }]) {
    assert.equal(DraftStatusSchema.safeParse(value).success, false);
  }
});
