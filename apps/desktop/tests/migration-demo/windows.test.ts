import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { entryIds, identity, isShortcut, plannedEntries, sameEntry, type Entry, type EntryId, type Registry } from "../../src/migration-demo/windows/entrances.js";
import { digest, durableJson, fixturePaths, readJson, restore, takeover, verifyFiles, type Digests, type Journal, type WindowsHost } from "../../src/migration-demo/windows/transaction.js";

const cleanup: string[] = [];
afterEach(() => { for (const p of cleanup.splice(0)) rmSync(p, { recursive: true, force: true }); });
const slot = "C:\\Users\\Demo User\\AppData\\Local\\Programs\\Open Design";
const files = (version: "old" | "next") => ({
  [identity[version].exe]: Buffer.from(version + " app"),
  [identity[version].uninstall]: Buffer.from(version + " no removal"),
});
const digests = (version: "old" | "next"): Digests => Object.fromEntries(Object.entries(files(version)).map(([name, bytes]) => [name, digest(bytes)]));
const oldFiles = digests("old"), nextFiles = digests("next");

class SimulatedWindows implements WindowsHost {
  readonly writes: EntryId[] = [];
  readonly launches: string[] = [];
  failWrite?: EntryId;
  failLaunch = false;
  badStage = false;
  busy = false;
  conflict = false;
  conflictDuringProtocolWrite = false;
  failRestore = false;
  constructor(readonly root: string) {
    mkdirSync(join(root, "HKCU"));
    mkdirSync(join(root, "Start Menu"));
    mkdirSync(join(root, "Desktop"));
  }
  private entryPath(id: EntryId) {
    return isShortcut(id) ? join(this.root, id === "startMenu" ? "Start Menu" : "Desktop", "Open Design Migration PoC.lnk")
      : join(this.root, "HKCU", id + ".json");
  }
  read(id: EntryId): Entry {
    const path = this.entryPath(id);
    if (!existsSync(path)) return null;
    const bytes = readFileSync(path);
    const parsed = JSON.parse(bytes.toString("utf8")) as Exclude<Entry, null>;
    if (isShortcut(id) && !("keys" in parsed)) return { ...parsed, bytes: bytes.toString("base64") };
    return parsed;
  }
  seed(id: EntryId, value: Entry) {
    if (value === null) { rmSync(this.entryPath(id), { force: true }); return; }
    if ("bytes" in value && value.bytes) writeFileSync(this.entryPath(id), Buffer.from(value.bytes, "base64"));
    else writeFileSync(this.entryPath(id), JSON.stringify(value, null, 2) + "\n");
  }
  write(id: EntryId, value: Entry, expected: Entry, mode: "forward" | "restore"): void {
    if (!sameEntry(this.read(id), expected)) throw new Error("owner changed before write");
    this.writes.push(id);
    if (mode === "forward" && id === "nextProtocol" && this.conflictDuringProtocolWrite) {
      this.conflict = true;
      throw new Error("machine default conflict during registration");
    }
    if (mode === "forward" && this.conflict && (id === "oldProtocol" || id === "nextProtocol")) {
      throw new Error("machine default conflict");
    }
    if (this.failWrite === id) {
      this.failWrite = undefined;
      // Simulate partial registry writes and abrupt loss of a shortcut.
      this.seed(id, value && "keys" in value ? { keys: [{ path: "", values: value.keys[0]!.values.slice(0, 1) }] } : null);
      throw new Error("injected write failure");
    }
    if (this.failRestore && value && "bytes" in value) throw new Error("locked shortcut");
    this.seed(id, value);
  }
  assertEligible() { if (this.conflict) throw new Error("machine default conflict"); }
  assertIdle() { if (this.busy) throw new Error("file lock"); }
  installStage(version: "old" | "next", target: string) {
    mkdirSync(target);
    for (const [name, bytes] of Object.entries(files(version))) writeFileSync(join(target, name), bytes);
    if (this.badStage) writeFileSync(join(target, identity[version].exe), "bad stage");
  }
  launchAndVerify(version: "old" | "next", path: string) {
    verifyFiles(path, digests(version));
    this.launches.push(version);
    if (this.failLaunch && version === "next") throw new Error("no readiness receipt");
  }
}
function makeFixture(desktop = true, startMenu = true) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "od-win-test-"));
  cleanup.push(root);
  const paths = fixturePaths(root);
  const host = new SimulatedWindows(root);
  host.installStage("old", paths.active);
  const old = plannedEntries(slot, "old", startMenu, desktop);
  for (const id of entryIds) host.seed(id, old[id]);
  const original = Object.fromEntries(entryIds.map(id => [id, host.read(id)]));
  writeFileSync(join(root, "local-project.txt"), "original project");
  const migrate = () => takeover(paths, host, slot, oldFiles, nextFiles);
  const recover = () => restore(paths, host, slot, oldFiles, nextFiles);
  const journal = () => readJson<Journal>(paths.journal);
  const checkOld = () => {
    verifyFiles(paths.active, oldFiles);
    expect(Object.fromEntries(entryIds.map(id => [id, host.read(id)]))).toEqual(original);
    expect(readFileSync(join(root, "local-project.txt"), "utf8")).toBe("original project");
    expect(journal().phase).toBe("restored");
    expect(host.launches.at(-1)).toBe("old");
  };
  return { host, paths, migrate, recover, journal, checkOld, original };
}

describe("Windows in-place fixture: transaction and offline restore", () => {
  it("swaps the exact install slot, redirects original links, protocol and App Paths, replaces ARP entry; restores bytes", () => {
    const f = makeFixture();
    f.migrate();
    verifyFiles(f.paths.active, nextFiles);
    verifyFiles(f.paths.backup, oldFiles);
    const expected = plannedEntries(slot, "next", true, true);
    for (const id of entryIds) expect(sameEntry(f.host.read(id), expected[id])).toBe(true);
    expect(f.host.read("oldUninstall")).toBeNull();
    expect(f.host.read("nextUninstall")).not.toBeNull();
    expect((f.host.read("nextProtocol") as Registry).keys.at(-1)?.values[0]?.data).toBe('"' + slot + '\\' + identity.next.exe + '" "%1"');
    expect(f.journal().phase).toBe("committed");
    expect(f.host.launches).toEqual(["next"]);
    f.recover();
    f.checkOld();
    verifyFiles(f.paths.retained, nextFiles);
    f.recover(); // idempotent after restoration
    f.checkOld();
  });

  it("never creates links the user didn't have", () => {
    const f = makeFixture(false, false);
    f.migrate();
    expect(f.host.read("desktop")).toBeNull();
    expect(f.host.read("startMenu")).toBeNull();
    expect(f.host.writes).not.toContain("desktop");
    expect(f.host.writes).not.toContain("startMenu");
    f.recover();
    f.checkOld();
  });

  it.each(entryIds)("automatically restores after a partially written %s", id => {
    const f = makeFixture();
    f.host.failWrite = id;
    expect(f.migrate).toThrow("injected write failure");
    f.checkOld();
    expect(f.journal().history.some(x => x.phase === "write-intent:" + id)).toBe(true);
  });

  it("rejects corrupted staging without modifying entrances or active files", () => {
    const f = makeFixture();
    f.host.badStage = true;
    expect(f.migrate).toThrow("Payload digest mismatch");
    expect(f.host.writes).toEqual([]);
    expect(existsSync(f.paths.backup)).toBe(false);
    f.checkOld();
  });

  it("requires successful active-slot readiness, not installer exit alone", () => {
    const f = makeFixture();
    f.host.failLaunch = true;
    expect(f.migrate).toThrow("no readiness receipt");
    f.checkOld();
    expect(f.host.launches).toEqual(["next", "old"]);
  });

  it("fails closed on foreign protocol, machine choice, or running fixture", () => {
    const f = makeFixture();
    f.host.seed("nextProtocol", { keys: [{ path: "", values: [{ name: "", kind: "String", data: "another owner" }] }] });
    expect(f.migrate).toThrow("Unexpected original entrance: nextProtocol");
    f.host.seed("nextProtocol", null);
    f.host.conflict = true;
    expect(f.migrate).toThrow("machine default conflict");
    f.host.conflict = false;
    f.host.busy = true;
    expect(f.migrate).toThrow("file lock");
    expect(existsSync(f.paths.journal)).toBe(false);
    expect(f.host.writes).toEqual([]);
    verifyFiles(f.paths.active, oldFiles);
  });

  it("compensates the owned HKCU entries when a protected/machine default appears mid-commit", () => {
    const f = makeFixture();
    f.host.conflictDuringProtocolWrite = true;
    expect(f.migrate).toThrow("machine default conflict during registration");
    expect(f.host.conflict).toBe(true); // external default is untouched
    f.checkOld();
  });

  it("can restore after commit when a protected/machine default appears, without changing it", () => {
    const f = makeFixture();
    f.migrate();
    f.host.conflict = true;
    f.recover();
    expect(f.host.conflict).toBe(true);
    f.checkOld();
  });

  it("does not overwrite a foreign owner after commit", () => {
    const f = makeFixture();
    f.migrate();
    f.host.seed("nextProtocol", { keys: [{ path: "", values: [{ name: "", kind: "String", data: "another owner" }] }] });
    expect(f.recover).toThrow("Entrance owner changed: nextProtocol");
    verifyFiles(f.paths.active, nextFiles);
    verifyFiles(f.paths.backup, oldFiles);
  });

  it("recovers independently even if Next's executable is damaged or missing", () => {
    const f = makeFixture();
    f.migrate();
    rmSync(join(f.paths.active, identity.next.exe));
    f.recover();
    f.checkOld();
    expect(existsSync(join(f.paths.retained, identity.next.exe))).toBe(false);
  });

  it("checks the backup before moving a current installation", () => {
    const f = makeFixture();
    f.migrate();
    writeFileSync(join(f.paths.backup, identity.old.exe), "tampered");
    expect(f.recover).toThrow("Payload digest mismatch");
    verifyFiles(f.paths.active, nextFiles);
  });

  it("resumes restore after a locked shortcut prevented compensation", () => {
    const f = makeFixture();
    f.migrate();
    f.host.failRestore = true;
    expect(f.recover).toThrow("locked shortcut");
    verifyFiles(f.paths.active, oldFiles);
    expect(f.journal().phase).toMatch(/^restore-intent:/);
    f.host.failRestore = false;
    f.recover();
    f.checkOld();
  });

  it.each(["backup-only", "slot-replaced"] as const)("recovers interruption at %s before journal phase advances", state => {
    const f = makeFixture();
    f.migrate();
    const j = f.journal();
    for (const id of entryIds) f.host.seed(id, j.before[id]);
    j.intents = [];
    j.phase = "backup-intent";
    durableJson(f.paths.journal, j);
    if (state === "backup-only") renameSync(f.paths.active, f.paths.stage);
    f.recover();
    f.checkOld();
  });

  it("refuses concurrent helper and journal tampering", () => {
    const f = makeFixture();
    mkdirSync(f.paths.lock);
    expect(f.migrate).toThrow();
    rmSync(f.paths.lock, { recursive: true });
    f.migrate();
    const j = f.journal();
    j.after.nextProtocol = { keys: [] };
    durableJson(f.paths.journal, j);
    expect(f.recover).toThrow("Invalid journal entrance");
    verifyFiles(f.paths.active, nextFiles);
  });
});
