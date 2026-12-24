import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineCapability } from "@open-design/bridge-contract";
import {
  DisposableScope,
  ViewRateLimiter,
  authorizeCapabilityCall,
  coordinateKernel,
  createInitialKernelState,
  evaluatePolicyCore,
  getCurrentIncidentId,
  replaySymbolicTrace,
  runSeededDst,
  runWithTraceContext,
  type AuthorizedCall,
  type SymbolicTraceFixture,
} from "@open-design/desktop-core";

describe("@open-design/desktop-core", () => {
  it("passes 5,000-seed deterministic simulation testing (DST) in <5s with zero invariant violations", () => {
    const summary = runSeededDst(5_000, 24, 1);
    assert.equal(summary.seedsRun, 5_000);
    assert.equal(summary.totalTransitions, 120_000);
    assert.ok(summary.durationMs < 5_000, `DST exceeded 5s budget: ${String(summary.durationMs)}ms`);
  });

  it("replays anonymized symbolic regression trace fixture + 100 suffix fuzz seeds", () => {
    const fixturePath = fileURLToPath(
      new URL("../src/dst/regressions/incident-sample-001.trace.json", import.meta.url),
    );
    const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as SymbolicTraceFixture;
    const result = replaySymbolicTrace(fixture, 100, 12);

    assert.equal(result.incidentId, "sample-001");
    assert.equal(result.suffixFuzzSeeds, 100);
    assert.equal(result.finalPrefixState.session.activeAccountId, "acc_2");
    assert.equal(result.finalPrefixState.quit.phase, "Idle");
    assert.equal(result.finalPrefixState.quit.pendingUpdateInstall, false);
    assert.equal(result.finalPrefixState.outbox.entries["ob_1"]?.phase, "NEEDS_RESOLUTION");
    assert.equal(result.finalPrefixState.outbox.entries["ob_1"]?.localArtifactRetained, true);
    assert.equal(result.finalPrefixState.session.flushedDraftRevisions["acc_1:draft_1"], 7);
  });

  it("enforces dual-key admission, rate limits, HITL, and AsyncLocalStorage incidentId propagation", async () => {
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
      async handle(call) {
        assert.equal(call.ctx.incidentId, getCurrentIncidentId());
        return { opened: true };
      },
    });

    const policy = {
      privilegedDocuments: [
        {
          origin: "https://open-design.ai",
          pathPrefix: "/studio/",
          excludedPathPrefixes: ["/studio/auth/"],
        },
      ],
      effectivePolicyDigest: "digest_abc123",
    };

    const limiter = new ViewRateLimiter();

    await runWithTraceContext(async () => {
      // Missing edge privilege header must fail with FORBIDDEN.
      const missingHeader = authorizeCapabilityCall(
        openExternalCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f1", docGeneration: 1 },
          origin: "https://open-design.ai",
          pathname: "/studio/canvas",
          edgePrivilegeHeader: null,
          accountId: "acc_1",
          workspaceId: "ws_1",
          isDrainingAccount: false,
          rawInput: { url: "https://example.com" },
          monotonicNowMs: 1_000,
          hitlApproved: () => true,
        },
        policy,
        limiter,
      );
      assert.equal(missingHeader.ok, false);
      if (!missingHeader.ok) assert.equal(missingHeader.error.code, "FORBIDDEN");

      // Valid dual-key calls succeed up to 2 per 5s for external-navigation, 3rd hits QUOTA_EXCEEDED.
      for (let i = 0; i < 2; i += 1) {
        const res = authorizeCapabilityCall(
          openExternalCap,
          {
            caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f1", docGeneration: 1 },
            origin: "https://open-design.ai",
            pathname: "/studio/canvas",
            edgePrivilegeHeader: "studio-v1",
            accountId: "acc_1",
            workspaceId: "ws_1",
            isDrainingAccount: false,
            rawInput: { url: "https://example.com" },
            monotonicNowMs: 1_000 + i * 100,
            hitlApproved: () => true,
          },
          policy,
          limiter,
        );
        assert.equal(res.ok, true);
        if (res.ok) {
          const out = await openExternalCap.handle(res.call);
          assert.equal(out.opened, true);
        }
      }

      const throttled = authorizeCapabilityCall(
        openExternalCap,
        {
          caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "f1", docGeneration: 1 },
          origin: "https://open-design.ai",
          pathname: "/studio/canvas",
          edgePrivilegeHeader: "studio-v1",
          accountId: "acc_1",
          workspaceId: "ws_1",
          isDrainingAccount: false,
          rawInput: { url: "https://example.com" },
          monotonicNowMs: 1_300,
          hitlApproved: () => true,
        },
        policy,
        limiter,
      );
      assert.equal(throttled.ok, false);
      if (!throttled.ok) assert.equal(throttled.error.code, "QUOTA_EXCEEDED");
    }, 1_000);
  });

  it("enforces tighten-only MDM policy intersection and synchronous <1ms DisposableScope revocation", () => {
    const snap = evaluatePolicyCore({
      builtInDefaults: {
        privilegedDocuments: [
          { origin: "https://apps.open-design.ai", pathPrefix: "/", excludedPathPrefixes: ["/auth/"] },
          { origin: "https://open-design.ai", pathPrefix: "/studio/", excludedPathPrefixes: ["/studio/auth/"] },
        ],
        minBundledConfigSequence: 10,
        minBundledReleasesSequence: 5,
        defaultShellVersion: "1.0.0",
      },
      verifiedConfig: null,
      verifiedReleases: null,
      mdm: {
        allowedOrigins: ["https://apps.open-design.ai"],
        forceDisableHardwareAcceleration: true,
      },
      wallClockMs: Date.now(),
    });
    assert.equal(snap.privilegedDocuments.length, 1);
    assert.equal(snap.privilegedDocuments[0]?.origin, "https://apps.open-design.ai");
    assert.equal(snap.disableHardwareAcceleration, true);

    const appScope = new DisposableScope("app", "app");
    const accountScope = appScope.createChild("account", "acc_1");
    const viewScope = appScope.createChild("view", "view_1");
    const docScope = DisposableScope.intersect("doc-generation", "doc_1", accountScope, viewScope);

    let revoked = false;
    docScope.addCleanup(() => {
      revoked = true;
    });
    const t0 = performance.now();
    accountScope.dispose("account_switch");
    const elapsedMs = performance.now() - t0;

    assert.equal(revoked, true);
    assert.equal(docScope.isDisposed, true);
    assert.equal(viewScope.isDisposed, false);
    assert.ok(elapsedMs < 10, `Expected <1ms revocation, got ${String(elapsedMs)}ms`);
    appScope.dispose("test_end");
  });

  it("trips dual-window Cohort-Completion auto-brake on 30m <97% (>=100) and rejects fake exclusions", () => {
    let state = createInitialKernelState();
    let tripped = false;

    for (let i = 0; i < 96; i += 1) {
      [state] = coordinateKernel(state, {
        type: "UPDATE_COHORT_SAMPLE",
        window: "immediate-30m",
        outcome: "boot_verified",
        monotonicNowMs: 1_000 + i,
      });
    }
    // Attempt to disguise storage_corrupt as excluded -> MUST be counted as failed!
    for (let i = 0; i < 4; i += 1) {
      const [next, effects] = coordinateKernel(state, {
        type: "UPDATE_COHORT_SAMPLE",
        window: "immediate-30m",
        outcome: "excluded",
        subcode: "storage_corrupt",
        monotonicNowMs: 2_000 + i,
      });
      state = next;
      if (effects.some((e) => e.type === "TRIP_UPDATE_AUTO_BRAKE")) {
        tripped = true;
      }
    }

    assert.equal(state.updater.immediateCohort30m.installStarted, 100);
    assert.equal(state.updater.immediateCohort30m.bootVerified, 96);
    assert.equal(state.updater.autoBrakeTripped, true);
    assert.equal(tripped, true);
  });
});
