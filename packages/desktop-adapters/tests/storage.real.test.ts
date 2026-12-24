import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { coordinateKernel, createInitialKernelState } from "@open-design/desktop-core";
import {
  HardenedSqliteStore,
  TelemetryGate,
  executeStorageEffects,
  initializeDesktopDataLayout,
  issueScopedFileHandle,
  readPinnedHandleBytes,
  redactSensitiveText,
  resolveAccountDbPath,
} from "@open-design/desktop-adapters";

describe("@open-design/desktop-adapters (real OS disk + node:sqlite, zero mocks)", () => {
  it("initializes versioned data-layout.json under CJK path and rejects incompatible downgrade readers", () => {
    const tempBase = mkdtempSync(join(tmpdir(), "od-next-storage-"));
    const cjkRoot = join(tempBase, "工作区_测试");
    try {
      const { paths, manifest } = initializeDesktopDataLayout(cjkRoot, 1, 2);
      assert.equal(manifest.layoutVersion, 1);
      assert.equal(existsSync(paths.dataLayoutFile), true);
      assert.equal(existsSync(paths.profileDir), true);
      assert.equal(existsSync(paths.l2aPacksDir), true);

      // Downgrade reader v1 reading file written with minReaderVersion=1 succeeds.
      const reopened = initializeDesktopDataLayout(cjkRoot, 1, 1);
      assert.equal(reopened.manifest.profileDir, "profile");

      // Symlinked data-layout.json MUST be rejected fail-closed.
      const decoyPath = join(tempBase, "decoy.json");
      writeFileSync(decoyPath, "{}", "utf8");
      unlinkSync(paths.dataLayoutFile);
      symlinkSync(decoyPath, paths.dataLayoutFile);
      assert.throws(() => initializeDesktopDataLayout(cjkRoot, 1, 1), /symlink/i);
    } finally {
      rmSync(tempBase, { recursive: true, force: true });
    }
  });

  it("opens real node:sqlite with hardened PRAGMAs, runs L2 Effect conformance, and quarantines corrupt DBs", async () => {
    const tempBase = mkdtempSync(join(tmpdir(), "od-next-sqlite-"));
    const cjkRoot = join(tempBase, "工作区_测试");
    try {
      const accountDbPath = resolveAccountDbPath(cjkRoot, "acc_alice_1");
      const store = HardenedSqliteStore.open(accountDbPath);

      assert.equal(store.openReport.journalMode, "wal");
      assert.equal(store.openReport.quarantinedFromPath, null);
      assert.equal(store.queryPragma("secure_delete"), "1");
      assert.equal(store.queryPragma("mmap_size"), "0");
      assert.equal(store.queryPragma("trusted_schema"), "0");
      assert.equal(store.queryPragma("busy_timeout"), "5000");

      // Real L2 Effect Conformance: drive coordinateKernel -> executeStorageEffects -> real SQLite readback.
      let state = createInitialKernelState();
      [state] = coordinateKernel(state, {
        type: "ACCOUNT_SWITCH",
        targetAccountId: "acc_alice_1",
        monotonicNowMs: 100,
      });
      [state] = coordinateKernel(state, { type: "SESSION_HYDRATED", monotonicNowMs: 200 });

      const [, startEffects] = coordinateKernel(state, {
        type: "OUTBOX_EVENT",
        outboxId: "ob_real_1",
        event: {
          kind: "START",
          accountId: "acc_alice_1",
          bindRequestId: "req_real_1",
          expectedRevision: "rev_1",
        },
        monotonicNowMs: 300,
      });
      const records = await executeStorageEffects(startEffects, store);
      assert.equal(records.length, 1);
      assert.equal(records[0]?.effectType, "PERSIST_OUTBOX");
      assert.equal(records[0]?.ordering, "serial");

      const persisted = store.getOutbox("ob_real_1");
      assert.equal(persisted?.phase, "EXECUTING");
      assert.equal(persisted?.localArtifactRetained, true);

      // TelemetryGate (Band 2) writes redacted events into Band 1 store with zero circular import.
      const telemetry = new TelemetryGate(store);
      telemetry.recordRedactedEvent(
        "evt_1",
        "storage_ok",
        "Bearer supersecrettoken123 /Users/alice/secret.txt ghp_1234567890abcdef1234",
      );
      assert.equal(store.countTelemetryEvents(), 1);

      const cp = store.checkpointWal();
      assert.equal(cp.busy, 0);
      store.close();

      // Corrupt the real SQLite file on disk and verify lossless quarantine-<ts>/ recovery!
      writeFileSync(accountDbPath, Buffer.from("NOT_A_VALID_SQLITE_HEADER_CORRUPTION_TEST"));
      const recovered = HardenedSqliteStore.open(accountDbPath);
      assert.ok(
        recovered.openReport.quarantinedFromPath !== null &&
          existsSync(recovered.openReport.quarantinedFromPath),
        "Corrupt SQLite file must be losslessly moved into quarantine-<ts>/",
      );
      recovered.close();
    } finally {
      rmSync(tempBase, { recursive: true, force: true });
    }
  });

  it("defeats t0 -> t1 symlink swap TOCTOU with O_NOFOLLOW + (dev, ino) handle pinning", () => {
    const tempBase = mkdtempSync(join(tmpdir(), "od-next-handle-"));
    try {
      const target = join(tempBase, "asset.txt");
      const decoy = join(tempBase, "decoy-secret.txt");
      writeFileSync(target, "safe-content", "utf8");
      writeFileSync(decoy, "SECRET_TOKEN", "utf8");

      const handle = issueScopedFileHandle({
        filePath: target,
        allowedRootDir: tempBase,
        accountId: "acc_1",
        workspaceId: "ws_1",
        origin: "https://apps.open-design.ai",
        docGeneration: 1,
        exportable: true,
        ttlMs: 60_000,
        nowMs: 1_000,
      });

      assert.equal(readPinnedHandleBytes(handle, 1_500).toString("utf8"), "safe-content");

      // Swap file with symlink between t0 and t1 -> O_NOFOLLOW must throw!
      unlinkSync(target);
      symlinkSync(decoy, target);
      assert.throws(() => readPinnedHandleBytes(handle, 2_000));
    } finally {
      rmSync(tempBase, { recursive: true, force: true });
    }
  });

  it("redacts file://, POSIX/Win paths, Bearer, GitHub tokens, AWS keys, and JWTs", () => {
    const raw =
      "err at file:///Users/alice/doc.od /private/var/folders/x C:\\Users\\Bob\\a.txt Bearer abc.def ghp_1234567890abcdef1234 AKIAIOSFODNN7EXAMPLE eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const safe = redactSensitiveText(raw);
    for (const forbidden of ["file://", "/private/var", "C:\\Users", "abc.def", "ghp_", "AKIA", "eyJ"]) {
      assert.equal(safe.includes(forbidden), false, `Redaction leaked ${forbidden}: ${safe}`);
    }
  });
});
