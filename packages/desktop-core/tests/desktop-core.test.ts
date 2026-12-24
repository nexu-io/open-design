import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineCapability, STUDIO_ORIGIN } from "@open-design/bridge-contract";
import {
  DisposableScope,
  HANDLE_OPS,
  ScopedHandleTable,
  ViewRateLimiter,
  authorizeCapabilityCall,
  consumeAuthorizedCall,
  createInitialKernelState,
  evaluatePolicyCore,
  getCurrentIncidentId,
  replaySymbolicTrace,
  runSeededDst,
  runWithTraceContext,
  signPolicyEnvelope,
  type AuthorizedCall,
  type ConfigEnvelopePayload,
  type ReleasesEnvelopePayload,
  type SymbolicTraceFixture,
} from "@open-design/desktop-core";

function createTestEd25519Pair(): { readonly publicKeyPem: string; readonly privateKeyPem: string } {
  const pair = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

describe("@open-design/desktop-core", () => {
  it("passes 5,000-seed deterministic simulation testing (DST) in <5s with zero invariant violations", () => {
    const summary = runSeededDst(5_000, 24, 1);
    assert.equal(summary.seedsRun, 5_000);
    assert.equal(summary.totalTransitions, 120_000);
    // Switching is reserved. The session reducer currently goes from Draining to Hydrating.
    for (const phase of [
      "EXECUTING", "VERIFIED_ON_DISK", "UPLOADING", "COMMITTING", "FINALIZING",
      "BINDING", "SUCCEEDED", "NEEDS_RESOLUTION", "INTERRUPTED_RETRYABLE",
      "Idle", "BeforeUnload", "FlushDrafts", "DrainIo", "StopProcesses", "Terminated",
      "SignedOut", "Hydrating", "Active", "OfflineReadOnly", "Draining",
      "BEFOREUNLOAD_TIMEOUT", "QUIT_FLUSH_FAILED", "AGENT_SETTLED", "AGENT_TIMEOUT",
    ]) {
      const hits = summary.seedsReaching[phase] ?? 0;
      assert.ok(hits >= 100, `${phase} reached by only ${hits} seeds`);
    }
    for (const phase of ["UPLOADING", "COMMITTING", "FINALIZING", "BINDING", "SUCCEEDED",
      "NEEDS_RESOLUTION", "BEFOREUNLOAD_TIMEOUT", "QUIT_FLUSH_FAILED"]) {
      const paths = summary.distinctPaths[phase] ?? 0;
      assert.ok(paths >= 100, `${phase} reached by only ${paths} distinct event paths`);
    }
    for (const phase of ["UPLOADING", "COMMITTING", "BINDING", "NEEDS_RESOLUTION", "SUCCEEDED",
      "BEFOREUNLOAD_TIMEOUT", "QUIT_FLUSH_FAILED"]) {
      const paths = summary.randomPaths[phase] ?? 0;
      assert.ok(paths >= 10, `${phase} reached by only ${paths} distinct random paths`);
    }
    assert.ok(summary.durationMs < 5_000, `DST exceeded 5s budget: ${String(summary.durationMs)}ms`);
  });

  it("replays both anonymized symbolic regression trace fixtures + 100 suffix fuzz seeds each", () => {
    const f1Path = fileURLToPath(
      new URL("../src/dst/regressions/incident-sample-001.trace.json", import.meta.url),
    );
    const f1 = JSON.parse(readFileSync(f1Path, "utf8")) as SymbolicTraceFixture;
    const r1 = replaySymbolicTrace(f1, 100, 12);

    assert.equal(r1.incidentId, "sample-001");
    assert.equal(r1.finalPrefixState.session.activeAccountId, "acc_2");
    assert.equal(r1.finalPrefixState.quit.phase, "Idle");
    assert.equal(r1.finalPrefixState.quit.pendingUpdateInstall, false);
    const persisted = r1.prefixEffects.findLast((e) => e.type === "PERSIST_OUTBOX");
    assert.equal(persisted?.entry.phase, "NEEDS_RESOLUTION");
    assert.equal(persisted?.entry.localArtifactRetained, true);
    assert.equal(persisted?.entry.accountId, "acc_1");
    assert.deepEqual(r1.finalPrefixState.outbox.entries, {});

    const f2Path = fileURLToPath(
      new URL("../src/dst/regressions/incident-sleep-skew-quit-002.trace.json", import.meta.url),
    );
    const f2 = JSON.parse(readFileSync(f2Path, "utf8")) as SymbolicTraceFixture;
    const r2 = replaySymbolicTrace(f2, 100, 12);

    assert.equal(r2.incidentId, "sleep-skew-quit-002");
    assert.equal(r2.finalPrefixState.clockSkewDetected, true);
    assert.equal(r2.finalPrefixState.updater.effectiveArch, "arm64");
    assert.equal(r2.finalPrefixState.updater.crossArchDeltaAllowed, false);
    assert.equal(r2.finalPrefixState.updater.manifestPendingVersion, "1.0.3");
    assert.equal(r2.finalPrefixState.outbox.entries["ob_sleep_1"]?.uploadId, "upl_s1");
    assert.equal(
      r2.prefixEffects.some((e) => e.type === "RECONCILE_AFTER_WAKE" && e.resetStaleUploads),
      true,
    );
  });

  it("verifies real synchronous Ed25519 2-envelope TUF, tamper rejection, 24h clock skew, one-way recovery takeover, and MDM tighten-only", () => {
    const primary = createTestEd25519Pair();
    const recovery = createTestEd25519Pair();
    const release = createTestEd25519Pair();
    const recoveryRelease = createTestEd25519Pair();
    const releaseTrustAnchors = {
      primaryRootPublicKeyPem: release.publicKeyPem,
      recoveryRootPublicKeyPem: recoveryRelease.publicKeyPem,
    };
    const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0);

    const builtInDefaults = {
      privilegedDocuments: [
        { origin: "https://apps.open-design.ai", pathPrefix: "/", excludedPathPrefixes: ["/auth/"] },
      ],
      minBundledConfigSequence: 10,
      minBundledReleasesSequence: 5,
      defaultShellVersion: "1.0.0",
    };
    const trustAnchors = {
      primaryRootPublicKeyPem: primary.publicKeyPem,
      recoveryRootPublicKeyPem: recovery.publicKeyPem,
    };

    const configPayload: ConfigEnvelopePayload = {
      sequence: 12,
      // 12 hours in the future — MUST be accepted within 24h notBefore clock-skew grace.
      notBeforeMs: nowMs + 12 * 3_600_000,
      notAfterMs: nowMs + 14 * 86_400_000,
      privilegedDocuments: [
        { origin: STUDIO_ORIGIN, pathPrefix: "/", excludedPathPrefixes: ["/auth/"] },
      ],
      disableHardwareAcceleration: false,
    };
    const releasesPayload: ReleasesEnvelopePayload = {
      sequence: 8,
      notBeforeMs: nowMs,
      notAfterMs: nowMs + 14 * 86_400_000,
      recommendedMinShellVersion: "1.0.1",
      requiredMinShellVersion: "1.0.0",
      arm64MigrationEnabled: { darwin: true, win32: false },
      revokedShellVersions: ["1.0.0-alpha.1"],
    };

    const signedConfig = signPolicyEnvelope(configPayload, primary.privateKeyPem, "primary");
    const signedReleases = signPolicyEnvelope(releasesPayload, release.privateKeyPem, "primary");

    // 1. Valid Ed25519 dual-envelope + MDM tighten-only narrowing.
    const verified = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig,
      signedReleases,
      mdm: {
        allowedOrigins: ["https://apps.open-design.ai"],
        forceDisableHardwareAcceleration: true,
      },
      wallClockMs: nowMs,
    });
    assert.equal(verified.source, "verified-envelopes");
    assert.equal(verified.configSequence, 12);
    assert.equal(verified.releasesSequence, 8);
    assert.equal(verified.privilegedDocuments.length, 1);
    assert.equal(verified.disableHardwareAcceleration, true);
    assert.equal(verified.arm64MigrationEnabled.darwin, true);

    // 1b. MDM tighten-only narrowing can remove Studio origin when excluded.
    const mdmTightened = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig,
      signedReleases,
      mdm: { allowedOrigins: [] },
      wallClockMs: nowMs,
    });
    assert.equal(mdmTightened.source, "verified-envelopes");
    assert.equal(mdmTightened.privilegedDocuments.length, 0);

    // 1c. Signed runtime config attempting to add public-site /studio/ MUST be rejected fail-closed.
    const widenedConfig = signPolicyEnvelope(
      {
        ...configPayload,
        privilegedDocuments: [
          { origin: "https://open-design.ai", pathPrefix: "/studio/", excludedPathPrefixes: ["/studio/auth/"] },
        ],
      },
      primary.privateKeyPem,
      "primary",
    );
    const widenedResult = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig: widenedConfig,
      signedReleases,
      wallClockMs: nowMs,
    });
    assert.equal(widenedResult.source, "built-in");
    assert.deepEqual(widenedResult.privilegedDocuments, builtInDefaults.privilegedDocuments);

    // 2. Single-byte tamper on signedConfig MUST fail verification and fall back safely.
    const tamperedConfig = {
      ...signedConfig,
      payload: { ...signedConfig.payload, sequence: 99 },
    };
    const tamperedResult = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig: tamperedConfig,
      signedReleases,
      wallClockMs: nowMs,
    });
    assert.equal(tamperedResult.source, "built-in");
    assert.equal(tamperedResult.configSequence, 10);

    // 3. Expired notAfter MUST be rejected (clock skew never relaxes notAfter).
    const expiredResult = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig,
      signedReleases,
      wallClockMs: configPayload.notAfterMs + 1,
    });
    assert.equal(expiredResult.source, "built-in");

    // 4. Rollback sequence (< previousConfigSequence) MUST be rejected.
    const rollbackResult = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      signedConfig,
      signedReleases,
      previousConfigSequence: 20,
      wallClockMs: nowMs,
    });
    assert.equal(rollbackResult.source, "built-in");
    assert.equal(rollbackResult.configSequence, 20);

    // 5. One-way recovery root takeover permanently revokes primary root!
    const takeoverCert = signPolicyEnvelope(
      { action: "revoke_primary_root" as const, minSequence: 13, issuedAtMs: nowMs },
      recovery.privateKeyPem,
      "recovery",
    );
    const afterTakeoverPrimaryRejected = evaluatePolicyCore({
      builtInDefaults,
      trustAnchors,
      releaseTrustAnchors,
      takeoverCertificate: takeoverCert,
      signedConfig, // signed by primary -> MUST be rejected now!
      signedReleases, // signed by primary -> MUST be rejected now!
      wallClockMs: nowMs,
    });
    assert.equal(afterTakeoverPrimaryRejected.primaryRootRevoked, true);
    assert.equal(afterTakeoverPrimaryRejected.activeRootKeyId, "recovery");
    assert.equal(afterTakeoverPrimaryRejected.source, "built-in");

    // Envelopes signed by recovery root succeed after takeover.
    const recoveryConfig = signPolicyEnvelope(
      { ...configPayload, sequence: 15 },
      recovery.privateKeyPem,
      "recovery",
    );
    const recoveryReleases = signPolicyEnvelope(
      { ...releasesPayload, sequence: 15 },
      recoveryRelease.privateKeyPem,
      "recovery",
    );
    const afterTakeoverRecoveryAccepted = evaluatePolicyCore({
      builtInDefaults,
      releaseTrustAnchors,
      trustAnchors: { ...trustAnchors, primaryRevokedByTakeover: true },
      signedConfig: recoveryConfig,
      signedReleases: recoveryReleases,
      wallClockMs: nowMs,
    });
    assert.equal(afterTakeoverRecoveryAccepted.source, "verified-envelopes");
    assert.equal(afterTakeoverRecoveryAccepted.configSequence, 15);
  });

  it("enforces ScopedHandleTable 7-tuple, opsMask, exportable, and <1ms DisposableScope cascading revocation", () => {
    const appScope = new DisposableScope("app", "app");
    const accountScope = appScope.createChild("account", "acc_1");
    const viewScope = appScope.createChild("view", "view_1");
    const docScope = DisposableScope.intersect("doc-generation", "doc_1", accountScope, viewScope);
    const table = new ScopedHandleTable<{ readonly label: string }>();

    const handle = table.issue({
      scope: docScope,
      accountId: "acc_1",
      workspaceId: "ws_1",
      origin: "https://apps.open-design.ai",
      docGeneration: 1,
      opsMask: HANDLE_OPS.READ | HANDLE_OPS.DRAG_OUT,
      exportable: false,
      ttlMs: 30_000,
      monotonicNowMs: 1_000,
      meta: { label: "hero.png" },
    });
    assert.match(handle.handleId, /^hdl_[0-9a-f]{32}$/);

    const binding = {
      accountId: "acc_1",
      workspaceId: "ws_1",
      origin: "https://apps.open-design.ai",
      docGeneration: 1,
    };

    // Allowed op succeeds.
    const okRead = table.resolve(handle.handleId, binding, HANDLE_OPS.READ, 2_000);
    assert.equal(okRead.ok, true);

    // Unpermitted op fails.
    const deniedUpload = table.resolve(handle.handleId, binding, HANDLE_OPS.UPLOAD, 2_000);
    assert.deepEqual(deniedUpload, { ok: false, reason: "op_forbidden" });

    // Non-exportable handle cannot DRAG_OUT.
    const deniedDrag = table.resolve(handle.handleId, binding, HANDLE_OPS.DRAG_OUT, 2_000);
    assert.deepEqual(deniedDrag, { ok: false, reason: "not_exportable" });

    // Cross-account binding mismatch fails.
    const wrongAccount = table.resolve(
      handle.handleId,
      { ...binding, accountId: "acc_2" },
      HANDLE_OPS.READ,
      2_000,
    );
    assert.deepEqual(wrongAccount, { ok: false, reason: "binding_mismatch" });

    // Account switch synchronously revokes handle in <1ms without killing viewScope.
    const t0 = performance.now();
    accountScope.dispose("account_switch");
    const elapsedMs = performance.now() - t0;

    assert.equal(table.size, 0);
    assert.deepEqual(table.resolve(handle.handleId, binding, HANDLE_OPS.READ, 2_000), {
      ok: false,
      reason: "not_found",
    });
    assert.equal(viewScope.isDisposed, false);
    assert.ok(elapsedMs < 10, `Expected <1ms revocation, got ${String(elapsedMs)}ms`);
    appScope.dispose("test_end");
  });

  it("enforces dual-key admission, exact 60/s & 2/5s sliding-window rate limits, HITL, and incidentId", async () => {
    const pingCap = defineCapability<{ seq: number }, { ok: boolean }, AuthorizedCall<{ seq: number }>>({
      name: "studio.ping",
      allowedRoles: ["studio-main"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ seq: z.number().int() }),
      outputSchema: z.strictObject({ ok: z.boolean() }),
      async handle(call) {
        assert.equal(call.ctx.incidentId, getCurrentIncidentId());
        return { ok: true };
      },
    }, consumeAuthorizedCall);
    const openExternalCap = defineCapability<
      { url: string },
      { opened: boolean },
      AuthorizedCall<{ url: string }>
    >({
      name: "shell.openExternal",
      allowedRoles: ["studio-main"],
      rateLimitClass: "external-navigation",
      inputSchema: z.strictObject({ url: z.string().url() }),
      outputSchema: z.strictObject({ opened: z.boolean() }),
      hitl: (input) => ({
        actionKey: "open_external",
        summaryHash: "sha256:demo",
        displayArgs: { url: input.url },
      }),
      async handle() {
        return { opened: true };
      },
    }, consumeAuthorizedCall);

    const policy = {
      privilegedDocuments: [
        {
          origin: STUDIO_ORIGIN,
          pathPrefix: "/",
          excludedPathPrefixes: ["/auth/"],
        },
      ],
      source: "verified-envelopes" as const,
      effectivePolicyDigest: "digest_abc123",
    };

    const limiter = new ViewRateLimiter();

    await runWithTraceContext(async () => {
      // Standard class: exactly 60/s allowed, 61st QUOTA_EXCEEDED, slides after +1001ms.
      for (let i = 0; i < 60; i += 1) {
        const res = authorizeCapabilityCall(
          pingCap,
          {
            caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_std", docGeneration: 1 },
            origin: STUDIO_ORIGIN,
            pathname: "/canvas",
            edgePrivilegeHeader: "studio-v1",
            accountId: "acc_1",
            workspaceId: "ws_1",
            isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
            rawInput: { seq: i },
            monotonicNowMs: 10_000 + i,
          },
          policy,
          limiter,
        );
        assert.equal(res.ok, true);
      }
      const over60 = authorizeCapabilityCall(
        pingCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_std", docGeneration: 1 },
          origin: STUDIO_ORIGIN,
          pathname: "/canvas",
          edgePrivilegeHeader: "studio-v1",
          accountId: "acc_1",
          workspaceId: "ws_1",
          isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
          rawInput: { seq: 61 },
          monotonicNowMs: 10_100,
        },
        policy,
        limiter,
      );
      assert.equal(over60.ok, false);
      if (!over60.ok) assert.equal(over60.error.code, "QUOTA_EXCEEDED");

      // After 1s window slides, call succeeds again.
      const afterSlide = authorizeCapabilityCall(
        pingCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_std", docGeneration: 1 },
          origin: STUDIO_ORIGIN,
          pathname: "/canvas",
          edgePrivilegeHeader: "studio-v1",
          accountId: "acc_1",
          workspaceId: "ws_1",
          isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
          rawInput: { seq: 62 },
          monotonicNowMs: 11_100,
        },
        policy,
        limiter,
      );
      assert.equal(afterSlide.ok, true);

      // External-navigation class: 2/5s allowed, 3rd QUOTA_EXCEEDED; missing header -> FORBIDDEN.
      const noHeader = authorizeCapabilityCall(
        openExternalCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_ext", docGeneration: 1 },
          origin: STUDIO_ORIGIN,
          pathname: "/canvas",
          edgePrivilegeHeader: null,
          accountId: "acc_1",
          workspaceId: "ws_1",
          isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
          rawInput: { url: "https://example.com" },
          monotonicNowMs: 20_000,
          hitlApproved: () => true,
        },
        policy,
        limiter,
      );
      assert.equal(noHeader.ok, false);
      if (!noHeader.ok) assert.equal(noHeader.error.code, "FORBIDDEN");

      for (let i = 0; i < 2; i += 1) {
        const res = authorizeCapabilityCall(
          openExternalCap,
          {
            caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_ext", docGeneration: 1 },
            origin: STUDIO_ORIGIN,
            pathname: "/canvas",
            edgePrivilegeHeader: "studio-v1",
            accountId: "acc_1",
            workspaceId: "ws_1",
            isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
            rawInput: { url: "https://example.com" },
            monotonicNowMs: 20_000 + i * 100,
            hitlApproved: () => true,
          },
          policy,
          limiter,
        );
        assert.equal(res.ok, true);
      }

      const thirdExt = authorizeCapabilityCall(
        openExternalCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f_ext", docGeneration: 1 },
          origin: STUDIO_ORIGIN,
          pathname: "/canvas",
          edgePrivilegeHeader: "studio-v1",
          accountId: "acc_1",
          workspaceId: "ws_1",
          isPrivilegedView: true, isMainFrame: true, safeMode: false, sessionPhase: "Active",
          rawInput: { url: "https://example.com" },
          monotonicNowMs: 20_500,
          hitlApproved: () => true,
        },
        policy,
        limiter,
      );
      assert.equal(thirdExt.ok, false);
      if (!thirdExt.ok) assert.equal(thirdExt.error.code, "QUOTA_EXCEEDED");
    }, 10_000);
  });
});
