import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { crc32 } from "node:zlib";
import { createInitialKernelState } from "@open-design/desktop-core";
import { exportDiagnosticBundle, HardenedSqliteStore } from "@open-design/desktop-adapters";

it("exports only fixed diagnostic counters and runtime facts from a populated profile", async () => {
  const dir = mkdtempSync(join(tmpdir(), "private-profile-"));
  const store = HardenedSqliteStore.open(join(dir, "account-name.db"));
  try {
    const backup = "codex-a81104a6-c5e6-40d8-9aaa-058db479a503.bak";
    const secret = "fake-key-only-in-the-recovery-copy";
    mkdirSync(join(dir, "agent-backups"));
    writeFileSync(join(dir, "agent-backups", backup), secret, { mode: 0o600 });
    const markers = [
      "Bearer fixture-only", "Cookie: sid=fixture", "private draft", "alice@example.test",
      "file:///private/var/profile", "C:\\Users\\private-name", "ghp_fixture", "eyJfixture.payload.fixture",
      "10.42.0.99", "192.168.1.50", "https://api.example.test/cb?code=sec123&token=tok456",
      "Authorization: Basic dXNlcjpwYXNz", "sk-live-secret987654", "Bearer%20encodedtoken",
    ];
    const text = markers.join(" ");
    store.saveDraft({ draftId: "private-id", revision: 1, payloadJson: JSON.stringify(text), updatedAtMs: 1 });
    store.enqueueTelemetryEvent("sensitive-event", JSON.stringify({ text }), 2);
    const initial = createInitialKernelState({ shellVersion: "1.0.0-private" });
    const state = {
      ...initial,
      boot: { ...initial.boot, gpuFingerprintHash: text },
      session: { ...initial.session, activeAccountId: text, deferredDeepLinks: [text] },
      updater: { ...initial.updater, brakeReason: text },
    };
    const output = join(dir, "diagnostics.zip");
    const results = await Promise.allSettled([
      exportDiagnosticBundle(output, state, store),
      exportDiagnosticBundle(output, state, store),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(readdirSync(dir).some((name) => name.includes(".tmp")), false);
    const original = readFileSync(output);
    const name = Buffer.from("diagnostics.json");
    const end = original.subarray(-22);
    assert.equal(end.readUInt32LE(0), 0x06054b50);
    assert.equal(end.readUInt16LE(10), 1);
    const central = end.readUInt32LE(16);
    assert.equal(original.readUInt32LE(central), 0x02014b50);
    assert.deepEqual(original.subarray(central + 46, -22), name);
    assert.equal(original.readUInt32LE(0), 0x04034b50);
    assert.equal(original.readUInt16LE(8), 0); // STORE
    assert.deepEqual(original.subarray(30, 30 + name.length), name);
    const data = original.subarray(30 + name.length, central);
    assert.equal(crc32(data), original.readUInt32LE(central + 16));
    assert.equal(data.length, original.readUInt32LE(central + 24));
    const raw = data.toString("utf8");
    for (const marker of [...markers, "agent-backups", backup, secret, dir, "private-id", "sensitive-event", "1.0.0-private"]) {
      assert.ok(!original.includes(marker));
    }
    assert.deepEqual(JSON.parse(raw), {
      schemaVersion: 1, platform: process.platform, arch: process.arch, node: process.versions.node,
      electron: process.versions.electron ?? null, shell: null, safeMode: false, guiReady: false,
      bootCrashes: 0, pendingUpdateInstall: false, outboxEntries: 0, queuedTelemetry: 1,
      wal: true, quarantined: false, writerVersion: store.openReport.writerVersion,
    });
    if (process.platform !== "win32") {
      assert.equal(statSync(output).mode & 0o777, 0o600);
      symlinkSync(output, join(dir, "link"));
      await assert.rejects(exportDiagnosticBundle(join(dir, "link"), state, store), { code: "EEXIST" });
      symlinkSync(join(dir, "nonexistent-target"), join(dir, "dangling"));
      await assert.rejects(exportDiagnosticBundle(join(dir, "dangling"), state, store), { code: "EEXIST" });
      assert.equal(existsSync(join(dir, "nonexistent-target")), false);
    }
    assert.deepEqual(readFileSync(output), original);
    assert.equal(store.getDraft("private-id")?.payloadJson, JSON.stringify(text));
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects parent symlinks, relative paths, and honors AbortSignal cancellation atomically", async () => {
  const dir = mkdtempSync(join(tmpdir(), "diag-hardening-"));
  const store = HardenedSqliteStore.open(join(dir, "shell.db"));
  const state = createInitialKernelState({ shellVersion: "1.0.0" });
  try {
    await assert.rejects(exportDiagnosticBundle("relative-diagnostics.zip", state, store));

    for (const name of ["CON.zip", "nUl.backup.zip", "LPT9.zip", "com¹.zip", "bad.zip.", "x".repeat(241)]) {
      await assert.rejects(exportDiagnosticBundle(join(dir, name), state, store), { code: "INVALID_FILENAME" });
    }

    // AbortSignal cancellation leaves no output and no temp files
    const cancelledPath = join(dir, "cancelled.zip");
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      exportDiagnosticBundle(cancelledPath, state, store, { signal: controller.signal }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
    assert.equal(existsSync(cancelledPath), false);
    assert.equal(readdirSync(dir).some((name) => name.includes(".tmp")), false);

    if (process.platform !== "win32") {
      const victimDir = join(dir, "victim");
      const victimNested = join(victimDir, "nested");
      const parentLink = join(dir, "parent-link");
      mkdirSync(victimNested, { recursive: true });
      symlinkSync(victimDir, parentLink);
      await assert.rejects(exportDiagnosticBundle(join(parentLink, "escaped.zip"), state, store));
      await assert.rejects(exportDiagnosticBundle(join(parentLink, "nested", "escaped.zip"), state, store));
      assert.deepEqual(readdirSync(victimDir), ["nested"]);
      assert.deepEqual(readdirSync(victimNested), []);
    }

    await assert.rejects(exportDiagnosticBundle(`${join(dir, "trailing")}/`, state, store));

    // 10 concurrent exports on the same path: exactly 1 succeeds atomically, zero temp files remain
    const racePath = join(dir, "race.zip");
    const raceResults = await Promise.allSettled(
      Array.from({ length: 10 }, () => exportDiagnosticBundle(racePath, state, store)),
    );
    assert.equal(raceResults.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(readdirSync(dir).some((name) => name.includes(".tmp")), false);

    // Active non-aborted signal succeeds cleanly without temp file residue
    const okPath = join(dir, "ok.zip");
    const active = new AbortController();
    await exportDiagnosticBundle(okPath, state, store, { signal: active.signal });
    assert.equal(existsSync(okPath), true);
    assert.equal(readdirSync(dir).some((name) => name.includes(".tmp")), false);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
