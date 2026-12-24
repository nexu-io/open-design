import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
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
    const markers = [
      "Bearer fixture-only", "Cookie: sid=fixture", "private draft", "alice@example.test",
      "file:///private/var/profile", "C:\\Users\\private-name", "ghp_fixture", "eyJfixture.payload.fixture",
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
    for (const marker of [...markers, dir, "private-id", "sensitive-event", "1.0.0-private"]) {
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
    }
    assert.deepEqual(readFileSync(output), original);
    assert.equal(store.getDraft("private-id")?.payloadJson, JSON.stringify(text));
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
