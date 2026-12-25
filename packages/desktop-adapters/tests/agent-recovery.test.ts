import { endpoint } from "../dist/os-security/agent-cli.js";
import assert from "node:assert/strict";
import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { changeAgent, drainAgentChanges } from "../dist/storage/agent-change.js";
import { backupPath, readConfig, saveBackup } from "../dist/storage/agent-config.js";
import { checkBackups, recoveryLocation, recoveryWarning } from "../dist/storage/agent-recovery.js";

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "recovery-")));
  const paths = { claude: join(root, ".claude.json"), codex: join(root, "config.toml") };
  const directory = join(root, "agent-backups");
  return { root, paths, directory };
}

it("never snapshots a sign-in, including a failed or cancelled one", async () => {
  for (const outcome of ["success", "failure", "cancel"]) {
    const { root, paths, directory } = fixture();
    writeFileSync(paths.codex, "# private");
    const controller = new AbortController();
    const run = async key => {
      assert.equal(existsSync(directory), false);
      if (key === "login") {
        if (outcome === "cancel") controller.abort();
        if (outcome === "failure") throw Error("sign-in failed");
      }
      return JSON.stringify({ name: "opendesign", transport: { type: "streamable_http", url: endpoint } });
    };
    const result = changeAgent("codex", paths.codex, backupPath(root, "codex"), "login", true, run, controller.signal);
    if (outcome === "success") assert.equal(await result, "connected");
    else await assert.rejects(result);
    assert.equal(existsSync(directory), false);
  }
});

it("removes only byte-identical copies and remembers acknowledged leftovers across launches", () => {
  const { root, paths, directory } = fixture();
  const same = backupPath(root, "claude"), changed = backupPath(root, "claude"), missing = backupPath(root, "codex");
  writeFileSync(paths.claude, "{}\r\n");
  saveBackup(same, "{}\r\n");
  saveBackup(changed, "{}\n");
  saveBackup(missing, "# private");
  const notice = checkBackups(root, paths);
  assert.equal(notice?.directory, directory);
  assert.equal(existsSync(same), false);
  assert.equal(readConfig(changed), "{}\n");
  assert.equal(readConfig(missing), "# private");
  assert.equal(readConfig(paths.claude), "{}\r\n");
  assert.equal(existsSync(paths.codex), false);
  notice.acknowledge();
  assert.equal(checkBackups(root, paths), undefined);
  assert.equal(recoveryLocation(root), directory);
  assert.ok(recoveryWarning(root, true)?.includes(directory));
  assert.match(recoveryWarning(root, true), /密钥.*手动删除/);
  assert.match(recoveryWarning(root, false), /secrets.*Delete/);
  assert.equal(recoveryWarning(root, false, same), undefined);
  assert.ok(!readConfig(join(root, "agent-backups-seen.json")).includes("# private"));
  saveBackup(backupPath(root, "codex"), "# new");
  assert.equal(checkBackups(root, paths)?.directory, directory);
});

it("reports but never discards an identical backup under a linked data ancestor", () => {
  const { root, paths } = fixture();
  const alias = join(fixture().root, "Application Support");
  symlinkSync(root, alias, "junction");
  const data = join(alias, "unified-v1");
  const directory = join(data, "agent-backups");
  const backup = backupPath(data, "claude");
  writeFileSync(paths.claude, "{}");
  saveBackup(backup, "{}");

  const notice = checkBackups(data, paths);
  assert.equal(notice?.directory, directory);
  assert.equal(recoveryLocation(data), directory);
  assert.ok(recoveryWarning(data, true)?.includes(directory));
  assert.ok(recoveryWarning(data, false, backup)?.includes(backup));
  notice.acknowledge();
  assert.equal(checkBackups(data, paths), undefined);
  assert.equal(recoveryLocation(data, backup), backup);
  assert.equal(readConfig(backup), "{}");
});

it("ignores foreign names, directories, shared files and symlinks including the backup directory", () => {
  const { root, paths, directory } = fixture();
  mkdirSync(directory);
  writeFileSync(paths.claude, "{}");
  const foreign = join(directory, "claude-other.bak");
  writeFileSync(foreign, "{}");
  const unrelated = join(directory, "claude-00000000-0000-0000-0000-000000000000.bak");
  writeFileSync(unrelated, "{}");
  mkdirSync(backupPath(root, "claude"));
  const shared = backupPath(root, "claude");
  linkSync(foreign, shared);
  const linked = backupPath(root, "claude");
  if (process.platform !== "win32") symlinkSync(paths.claude, linked);
  assert.equal(checkBackups(root, paths), undefined);
  assert.equal(recoveryLocation(root), undefined);
  assert.ok(existsSync(shared) && existsSync(foreign) && existsSync(unrelated));
  if (process.platform !== "win32") assert.ok(existsSync(linked));
  const other = fixture();
  symlinkSync(directory, other.directory, "junction");
  const real = backupPath(root, "claude");
  saveBackup(real, "{}");
  assert.equal(checkBackups(other.root, paths), undefined);
  assert.equal(recoveryLocation(other.root), undefined);
  assert.equal(recoveryWarning(other.root, true), undefined);
  assert.ok(existsSync(real));
  const alias = join(root, "alias");
  symlinkSync(root, alias, "junction");
  assert.ok(checkBackups(root, { ...paths, claude: join(alias, ".claude.json") }));
  assert.ok(existsSync(real));
});

it("excludes a live backup and drains the compensating remove before shutdown", async () => {
  const { root, paths } = fixture();
  writeFileSync(paths.claude, "{}");
  const backup = backupPath(root, "claude");
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const controller = new AbortController();
  const run = async (key, signal) => {
    if (key === "add") {
      started.resolve();
      await release.promise;
      writeFileSync(paths.claude, JSON.stringify({ mcpServers: { opendesign: { type: "http", url: endpoint } } }));
      signal.throwIfAborted();
    }
    assert.equal(key, "remove");
    writeFileSync(paths.claude, "{}");
    return "";
  };
  const failed = assert.rejects(changeAgent("claude", paths.claude, backup, "add", false, run, controller.signal));
  await started.promise;
  assert.equal(checkBackups(root, paths), undefined);
  assert.equal(readConfig(backup), "{}");
  controller.abort();
  const drained = drainAgentChanges();
  release.resolve();
  await drained;
  assert.equal(readConfig(backup), undefined);
  assert.equal(readConfig(paths.claude), "{}");
  await failed;
});
