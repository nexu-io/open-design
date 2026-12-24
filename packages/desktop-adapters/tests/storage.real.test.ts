import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { coordinateKernel, createInitialKernelState } from "@open-design/desktop-core";
import {
  HardenedSqliteStore,
  IncompatibleSqliteSchemaError,
  TelemetryGate,
  buildWindowsProtocolCommand,
  executeStorageEffects,
  initializeDesktopDataLayout,
  issueScopedFileHandle,
  parseExternalDeepLink,
  readPinnedHandleBytes,
  redactSensitiveText,
  resolveAccountDbPath,
  sanitizeProcessArgv,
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
      [state] = coordinateKernel(state, { type: "SESSION_HYDRATED", hydrationId: state.session.hydrationId, outbox: store.loadOutbox("acc_alice_1"), accountId: "acc_alice_1", monotonicNowMs: 200 });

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

      assert.ok(persisted);
      let version = persisted.rowVersion;
      for (const phase of ["VERIFIED_ON_DISK", "UPLOADING", "FINALIZING", "BINDING", "NEEDS_RESOLUTION"] as const) {
        store.upsertOutbox({ ...persisted, phase, rowVersion: version + 1,
          uploadId: phase === "VERIFIED_ON_DISK" ? null : "upload",
          jobState: phase === "NEEDS_RESOLUTION" ? phase : "RUNNING" }, version);
        version++;
      }
      const rebound = { ...persisted, rowVersion: version + 1, uploadId: "upload", phase: "BINDING",
        bindRequestId: "req_real_2", expectedRevision: "rev_2", previousBindRequestIds: [persisted.bindRequestId] } as const;
      store.upsertOutbox(rebound, version);
      assert.deepEqual(store.getOutbox("ob_real_1"), rebound);
      assert.throws(() => store.upsertOutbox({
        ...rebound, accountId: "acc_bob_2", bindRequestId: "other",
      }, rebound.rowVersion), /account mismatch/);
      assert.deepEqual(store.getOutbox("ob_real_1"), rebound);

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

  it("proves CI v(prev) SQLite downgrade compatibility (1.1 -> 1.0) and fail-closed refusal on breaking v2.0", () => {
    const tempBase = mkdtempSync(join(tmpdir(), "od-next-vprev-"));
    try {
      const dbPath = join(tempBase, "account-state.sqlite");

      // Step 1: v1.1 writer writes additive column (minReaderVersion=1, writerVersion=2).
      const writer11 = HardenedSqliteStore.open(dbPath, {
        readerVersion: 2,
        writerVersion: 2,
        minReaderVersion: 1,
      });
      writer11.saveDraft({
        draftId: "draft_v11",
        revision: 4,
        payloadJson: JSON.stringify({ title: "中文画布" }),
        updatedAtMs: 1_700_000_000_000,
      });
      writer11.checkpointWal();
      writer11.close();

      // Step 2: v(prev) v1.0 reader opens exact same SQLite file cleanly with zero data loss!
      const reader10 = HardenedSqliteStore.open(dbPath, {
        readerVersion: 1,
        writerVersion: 1,
        minReaderVersion: 1,
      });
      assert.equal(reader10.openReport.quarantinedFromPath, null);
      assert.equal(reader10.openReport.minReaderVersion, 1);
      assert.equal(reader10.openReport.writerVersion, 2);
      const readBack = reader10.getDraft("draft_v11");
      assert.equal(readBack?.revision, 4);
      assert.equal(readBack?.payloadJson, JSON.stringify({ title: "中文画布" }));
      reader10.close();

      // Step 3: Breaking v2.0 schema (minReaderVersion=2) refuses v1.0 reader fail-closed WITHOUT quarantining DB.
      const writer20 = HardenedSqliteStore.open(dbPath, {
        readerVersion: 2,
        writerVersion: 3,
        minReaderVersion: 2,
      });
      writer20.close();

      assert.throws(
        () =>
          HardenedSqliteStore.open(dbPath, {
            readerVersion: 1,
            writerVersion: 1,
            minReaderVersion: 1,
          }),
        IncompatibleSqliteSchemaError,
      );
      assert.equal(existsSync(dbPath), true);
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

  it("enforces Windows `--` protocol terminator and external `od://` untrusted-input boundary", () => {
    assert.equal(
      buildWindowsProtocolCommand("C:\\Users\\Alice\\AppData\\Local\\Programs\\Open Design\\Open Design.exe"),
      '"C:\\Users\\Alice\\AppData\\Local\\Programs\\Open Design\\Open Design.exe" -- "%1"',
    );

    const sanitized = sanitizeProcessArgv(
      [
        "--no-sandbox",
        "--gpu-launcher=calc.exe",
        "--",
        "od://studio/project/p_1",
        "javascript:alert(1)",
      ],
      ["od", "opendesign", "openmotion"],
    );
    assert.deepEqual(sanitized.rejectedFlags, ["--no-sandbox", "--gpu-launcher=calc.exe"]);
    assert.deepEqual(sanitized.deepLinks, ["od://studio/project/p_1"]);

    const normal = parseExternalDeepLink("od://studio/project/p_1", ["od", "opendesign", "openmotion"]);
    assert.equal(normal.ok, true);
    if (normal.ok) assert.equal(normal.disposition, "focus-and-route");

    const sensitive = parseExternalDeepLink("od://admin/export-legacy", ["od"]);
    assert.equal(sensitive.ok, true);
    if (sensitive.ok) assert.equal(sensitive.disposition, "confirm-ui");

    assert.deepEqual(parseExternalDeepLink("file:///etc/passwd", ["od"]), {
      ok: false,
      reason: "scheme_not_allowed",
    });
    assert.deepEqual(parseExternalDeepLink("od://studio/../../secret", ["od"]), {
      ok: false,
      reason: "path_traversal",
    });
    assert.deepEqual(parseExternalDeepLink("od://studio/%2e%2e/%2e%2e/secret", ["od"]), {
      ok: false,
      reason: "path_traversal",
    });
    assert.deepEqual(parseExternalDeepLink("od://studio/p\r\n--inspect", ["od"]), {
      ok: false,
      reason: "control_chars",
    });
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

it("protects durable progress and bind history across account store reopens", () => {
  const root = mkdtempSync(join(tmpdir(), "od-retry-"));
  const path = resolveAccountDbPath(root, "alice");
  let store = HardenedSqliteStore.open(path);
  try {
    const base = { rowVersion: 1, outboxId: "shared", accountId: "alice", bindRequestId: "r1",
      expectedRevision: "v1", uploadId: null, phase: "EXECUTING", jobState: "RUNNING",
      localArtifactRetained: true } as const;
    store.upsertOutbox(base, 0);
    let version = 1;
    for (const phase of ["VERIFIED_ON_DISK", "UPLOADING", "COMMITTING", "FINALIZING",
      "BINDING", "NEEDS_RESOLUTION"] as const) {
      store.upsertOutbox({ ...base, rowVersion: version + 1, phase,
        uploadId: phase === "VERIFIED_ON_DISK" ? null : "u" }, version);
      version++;
      store.close();
      store = HardenedSqliteStore.open(path);
      assert.throws(() => store.upsertOutbox(base, 0), /progress/);
      assert.equal(store.getOutbox("shared")?.phase, phase);
    }
    const second = { ...base, rowVersion: version + 1, uploadId: "u", phase: "BINDING", bindRequestId: "r2", expectedRevision: "v2" } as const;
    store.upsertOutbox(second, version);
    store.close();
    store = HardenedSqliteStore.open(path);
    assert.deepEqual(store.loadOutbox("alice")[0]?.previousBindRequestIds, ["r1"]);
    assert.deepEqual(store.loadOutbox("bob"), []);
    assert.throws(() => store.upsertOutbox({ ...base, outboxId: "other" }, 0), /request/);
    const conflict = { ...second, rowVersion: second.rowVersion + 1, phase: "NEEDS_RESOLUTION" } as const;
    store.upsertOutbox(conflict, second.rowVersion);
    assert.throws(() => store.upsertOutbox({ ...base, rowVersion: conflict.rowVersion + 1,
      uploadId: "u", phase: "BINDING", expectedRevision: "v3" }, conflict.rowVersion), /Reused bind request/);
    assert.equal(store.getOutbox("shared")?.bindRequestId, "r2");
    const third = { ...second, rowVersion: conflict.rowVersion + 1, bindRequestId: "r3", expectedRevision: "v3" };
    store.upsertOutbox(third, conflict.rowVersion);
    store.upsertOutbox({ ...third, rowVersion: third.rowVersion + 1, phase: "SUCCEEDED", jobState: "SUCCEEDED" }, third.rowVersion);
    store.close();
    store = HardenedSqliteStore.open(path);
    assert.throws(() => store.upsertOutbox(base, 0), /progress/);
    assert.equal(store.getOutbox("shared")?.phase, "SUCCEEDED");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it("hydrates A from the reopened store before a repeated START and a late conflict", async () => {
  const root = mkdtempSync(join(tmpdir(), "od-switch-"));
  const path = (id: string) => resolveAccountDbPath(root, id);
  let store = HardenedSqliteStore.open(path("alice"));
  let state = createInitialKernelState();
  const step = async (input: import("@open-design/desktop-core").KernelInput) => {
    const [next, effects] = coordinateKernel(state, input);
    state = next;
    await executeStorageEffects(effects, store);
    return effects;
  };
  const switchTo = async (accountId: string) => {
    await step({ type: "ACCOUNT_SWITCH", targetAccountId: accountId, monotonicNowMs: 1 });
    if (state.session.phase === "Draining") {
      await step({ type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 2 });
      store.close();
      store = HardenedSqliteStore.open(path(accountId));
    }
    await step({ type: "SESSION_HYDRATED", hydrationId: state.session.hydrationId, accountId, outbox: store.loadOutbox(accountId), monotonicNowMs: 3 });
  };
  const job = (event: import("@open-design/desktop-core").OutboxTransition) =>
    step({ type: "OUTBOX_EVENT", outboxId: "same", event, monotonicNowMs: 4 });
  const start = { kind: "START", accountId: "alice", bindRequestId: "r1", expectedRevision: "v1" } as const;
  const conflict = { kind: "BIND_409_CONFLICT", accountId: "alice", bindRequestId: "r1" } as const;
  try {
    await switchTo("alice");
    await job(start);
    await job({ kind: "VERIFIED_ON_DISK", accountId: "alice" });
    for (const kind of ["UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"] as const) {
      await job({ kind, accountId: "alice", uploadId: "u" });
    }
    await job(conflict);
    await job({ kind: "USER_REBIND", accountId: "alice", nextBindRequestId: "r2", nextRevision: "v2" });
    await switchTo("bob");
    assert.equal(store.getOutbox("same"), null);
    await switchTo("alice");
    assert.deepEqual(await job(start), []);
    assert.deepEqual(await job(conflict), []);
    assert.equal(state.outbox.entries.same?.phase, "BINDING");
    assert.equal(store.getOutbox("same")?.bindRequestId, "r2");
    await job({ ...conflict, bindRequestId: "r2" });
    assert.deepEqual(await job({ kind: "USER_REBIND", accountId: "alice",
      nextBindRequestId: "r1", nextRevision: "v3" }), []);
    assert.equal(store.getOutbox("same")?.phase, "NEEDS_RESOLUTION");
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

for (const outcome of ["BIND_OK", "BIND_409_CONFLICT"] as const) {
  it(`L1/L2 keeps ${outcome} after stale hydration and serial effect replay`, async () => {
    const root = mkdtempSync(join(tmpdir(), "od-late-"));
    const path = resolveAccountDbPath(root, "alice");
    let store = HardenedSqliteStore.open(path);
    let state = createInitialKernelState();
    const reduce = (input: import("@open-design/desktop-core").KernelInput) => {
      const [next, effects] = coordinateKernel(state, input);
      state = next;
      return effects;
    };
    const request = (targetAccountId: string) => {
      let effects = reduce({ type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs: 1 });
      if (state.session.phase === "Draining") {
        effects = reduce({ type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: 2 });
      }
      const load = effects.find(e => e.type === "HYDRATE_ACCOUNT");
      assert.ok(load);
      return { type: "SESSION_HYDRATED", accountId: load.accountId, hydrationId: load.hydrationId,
        outbox: store.loadOutbox(load.accountId), monotonicNowMs: 3 } as const;
    };
    const job = async (event: import("@open-design/desktop-core").OutboxTransition) => {
      const effects = reduce({ type: "OUTBOX_EVENT", outboxId: "j", event, monotonicNowMs: 4 });
      await executeStorageEffects(effects, store);
      return effects;
    };
    try {
      reduce(request("alice"));
      const start = await job({ kind: "START", accountId: "alice", bindRequestId: "r", expectedRevision: "1" });
      state = createInitialKernelState();
      const stale = request("alice");
      reduce(stale);
      const early = await job({ kind: "VERIFIED_ON_DISK", accountId: "alice" });
      const uploading = await job({ kind: "UPLOAD_INIT", accountId: "alice", uploadId: "u" });
      for (const kind of ["UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"] as const) {
        await job({ kind, accountId: "alice", uploadId: "u" });
      }
      await job({ kind: outcome, accountId: "alice", bindRequestId: "r" });
      const saved = store.getOutbox("j");
      assert.equal(saved?.phase, outcome === "BIND_OK" ? "SUCCEEDED" : "NEEDS_RESOLUTION");
      assert.equal(saved.uploadId, "u");
      reduce(request("bob"));
      const fresh = request("alice");
      reduce(stale);
      assert.equal(state.session.phase, "Hydrating");
      reduce(fresh);
      assert.deepEqual(state.outbox.entries.j, saved);
      assert.deepEqual(await job({ kind: "VERIFIED_ON_DISK", accountId: "alice" }), []);
      await assert.rejects(executeStorageEffects(start, store), { reloadedOutbox: saved });
      for (const old of [early, uploading]) {
        const [result] = await executeStorageEffects(old, store);
        assert.deepEqual(result?.reloadedOutbox, saved);
      }
      store.close();
      store = HardenedSqliteStore.open(path);
      assert.deepEqual(store.getOutbox("j"), saved);
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
}

for (const replay of ["interrupt", "start"] as const) {
  it(`${replay === "interrupt" ? "T1" : "T2"} rejects an old ${replay} across same-key retries`, async () => {
    const root = mkdtempSync(join(tmpdir(), "od-outbox-generation-"));
    const path = resolveAccountDbPath(root, "alice");
    let store = HardenedSqliteStore.open(path);
    const reopen = () => {
      store.close();
      store = HardenedSqliteStore.open(path);
    };
    function hydrate() {
      const [pending, [load]] = coordinateKernel(createInitialKernelState(), {
        type: "ACCOUNT_SWITCH", targetAccountId: "alice", monotonicNowMs: 1,
      });
      assert.equal(load?.type, "HYDRATE_ACCOUNT");
      return coordinateKernel(pending, {
        type: "SESSION_HYDRATED", accountId: "alice", hydrationId: load.hydrationId,
        outbox: store.loadOutbox("alice"), monotonicNowMs: 2,
      })[0];
    }
    let state = hydrate();
    const submit = async (event: import("@open-design/desktop-core").OutboxTransition) => {
      const [next, effects] = coordinateKernel(state, {
        type: "OUTBOX_EVENT", outboxId: "job", event, monotonicNowMs: 3,
      });
      await executeStorageEffects(effects, store);
      state = next;
      return effects;
    };
    const start = { kind: "START", accountId: "alice", bindRequestId: "R1", expectedRevision: "v1" } as const;
    try {
      const initial = await submit(start);
      const interrupted = await submit({ kind: "SIMULATED_KILL_9", accountId: "alice" });
      reopen();
      state = hydrate();
      assert.equal(state.outbox.entries.job?.phase, "INTERRUPTED_RETRYABLE");
      assert.deepEqual(await submit({ ...start, bindRequestId: "other" }), []);
      assert.deepEqual(await submit({ ...start, expectedRevision: "v2" }), []);
      if (replay === "interrupt") {
        const retry = await submit(start);
        assert.equal(retry.length, 1);
        assert.deepEqual(await submit(start), []);
        reopen();
        const current = store.getOutbox("job");
        assert.equal(current?.phase, "EXECUTING");
        const [record] = await executeStorageEffects(interrupted, store);
        reopen();
        assert.deepEqual(store.getOutbox("job"), current);
        assert.deepEqual(record?.reloadedOutbox, current);
        state = hydrate();
        assert.deepEqual(await submit(start), []);
        const writes = [...initial, ...interrupted, ...retry].filter(e => e.type === "PERSIST_OUTBOX");
        assert.deepEqual(writes.map(e => [e.expectedRowVersion, e.entry.rowVersion]), [[0, 1], [1, 2], [2, 3]]);
      } else {
        const current = store.getOutbox("job");
        await assert.rejects(executeStorageEffects(initial, store), { reloadedOutbox: current });
        reopen();
        assert.deepEqual(store.getOutbox("job"), current);
        state = hydrate();
        assert.equal((await submit(start)).length, 1);
      }
      const row = store.getOutbox("job");
      assert.equal(row?.phase, "EXECUTING");
      assert.equal(row.bindRequestId, "R1");
      assert.equal(row.expectedRevision, "v1");
      assert.equal(row.rowVersion, 3);
    } finally {
      store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
}
