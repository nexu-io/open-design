import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { backupPath, prepareAgentDirectory, readConfig, saveBackup } from "../dist/storage/agent-config.js";
import { changeAgent } from "../dist/storage/agent-change.js";
import { endpoint, args, codexBinaries, codexStatus, findAgent, runAgent } from "../dist/os-security/agent-cli.js";

it("rejects unsafe profile roots and linked or shared configuration", async () => {
  for (const home of ["/", "/etc", "/home/..", "\\\\host\\share"]) {
    assert.equal(await findAgent("codex", home), undefined);
  }
  const root = mkdtempSync(join(realpathSync(tmpdir()), "agent-"));
  const file = join(root, "config");
  writeFileSync(file, "{}");
  linkSync(file, file + "-link");
  assert.throws(() => readConfig(file));
  mkdirSync(join(root, "directory"));
  assert.throws(() => readConfig(join(root, "directory")));
  symlinkSync(root, join(root, "alias"), "junction");
  writeFileSync(join(root, "other"), "valid");
  assert.equal(readConfig(join(root, "alias", "other")), "valid");
  assert.throws(() => prepareAgentDirectory(root, "relative"));
  const alias = join(root, "alias", "other");
  if (process.platform === "win32") assert.throws(() => prepareAgentDirectory(root, alias));
  else assert.equal(prepareAgentDirectory(root, alias), join(root, "agent-run"));
  assert.throws(() => readConfig(join(root, "alias")));
});

it("keeps private recovery copies only for incomplete operations", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const path = backupPath(root, "codex");
  const text = '# original\r\nmodel = "old"\r\n';
  const discard = saveBackup(path, text);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readConfig(path), text);
  assert.throws(() => saveBackup(path, "changed"));
  discard();
  assert.equal(readConfig(path), undefined);
  saveBackup(path, undefined)();
  assert.equal(readConfig(path), undefined);
});

it("allows Claude migrations and subsequent user edits while disconnecting only the matching URL", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const path = join(root, ".claude.json");
  const backup = backupPath(root, "claude");
  const signal = new AbortController().signal;
  const original = { migrationVersion: 14, numStartups: 42, mcpServers: { local: { url: "other" } } };
  writeFileSync(path, JSON.stringify(original));
  const run = async key => {
    const current = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(JSON.parse(readFileSync(backup, "utf8")), current);
    if (key === "add") {
      current.migrationVersion = 15;
      current.mcpServers.opendesign = { type: "http", url: endpoint };
    } else if (key === "remove") delete current.mcpServers.opendesign;
    else throw Error("logout failed");
    writeFileSync(path, JSON.stringify(current));
    return "";
  };
  assert.equal(await changeAgent("claude", path, backup, "add", true, run, signal), "manual");
  assert.equal(readConfig(backup), undefined);
  const edited = JSON.parse(readFileSync(path, "utf8"));
  edited.numStartups++;
  writeFileSync(path, JSON.stringify(edited));
  assert.equal(await changeAgent("claude", path, backup, "remove", true, run, signal), "revoke");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { ...original, numStartups: 43, migrationVersion: 15 });
  assert.equal(readConfig(backup), undefined);
});

it("continues after Codex keyring failure and verifies the URL again before remove", async () => {
  for (const concurrent of [false, true]) {
    const root = mkdtempSync(join(tmpdir(), "agent-"));
    const path = join(root, "config.toml");
    const backup = backupPath(root, "codex");
    const original = '[projects."/repo"]\ntrust_level = "trusted"\n';
    writeFileSync(path, original);
    let url = endpoint;
    const calls: string[] = [];
    const run = async key => {
      calls.push(key);
      if (key === "logout") {
        if (concurrent) url = "elsewhere";
        throw Error("keyring unavailable");
      }
      if (key === "remove") url = "";
      return url ? JSON.stringify({ name: "opendesign", enabled: true, transport: { type: "streamable_http", url } }) : "";
    };
    const pending = changeAgent("codex", path, backup, "remove", true, run, new AbortController().signal);
    if (concurrent) {
      await assert.rejects(pending);
      assert.deepEqual(calls, ["get", "logout", "get"]);
      assert.equal(readConfig(backup), original);
    } else {
      assert.equal(await pending, "revoke");
      assert.deepEqual(calls, ["get", "logout", "get", "remove", "get"]);
      assert.equal(readConfig(backup), undefined);
    }
  }
});

it("does not run a mutation on invalid JSON or an existing foreign entry", async () => {
  assert.equal(codexStatus('{"name":"opendesign","transport":{"url":"elsewhere"}}'), "conflict");
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const path = join(root, "config");
  for (const text of ['{"mcpServers":{"opendesign":{}}}', '[]', '{', '{"mcpServers":null}']) {
    writeFileSync(path, text);
    let calls = 0;
    await assert.rejects(changeAgent("claude", path, backupPath(root, "claude"), "add", true,
      async () => { calls++; return ""; }, new AbortController().signal));
    assert.equal(calls, 0);
    assert.equal(readConfig(path), text);
  }
});

it("waits for the aborted add to settle before rollback and keeps unrelated edits", async () => {
  const root = mkdtempSync(join(tmpdir(), "agent-"));
  const path = join(root, "config");
  const backup = backupPath(root, "claude");
  writeFileSync(path, "{}");
  const controller = new AbortController();
  const closed = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
  const run = async (key, signal) => {
    calls.push(key);
    if (key === "add") {
      started.resolve();
      await closed.promise;
      writeFileSync(path, JSON.stringify({ mcpServers: { opendesign: { type: "http", url: endpoint } }, numStartups: 9 }));
      signal.throwIfAborted();
    }
    assert.equal(key, "remove");
    assert.ok(!signal.aborted);
    writeFileSync(path, '{"numStartups":9}');
    return "";
  };
  const pending = changeAgent("claude", path, backup, "add", false, run, controller.signal);
  await started.promise;
  controller.abort();
  assert.deepEqual(calls, ["add"]);
  assert.equal(readConfig(backup), "{}");
  closed.resolve();
  await assert.rejects(pending);
  assert.deepEqual(calls, ["add", "remove"]);
  assert.equal(readConfig(backup), undefined);
  assert.equal(readConfig(path), '{"numStartups":9}');
});

it("uses fixed, user-scoped commands and the registered resource", () => {
  assert.deepEqual(args("claude", "add"), ["mcp", "add", "--scope", "user", "--transport", "http", "opendesign", endpoint]);
  assert.deepEqual(args("claude", "remove"), ["mcp", "remove", "--scope", "user", "opendesign"]);
  assert.deepEqual(args("codex", "add"), ["mcp", "add", "opendesign", "--url", endpoint]);
  assert.deepEqual(args("codex", "remove"), ["mcp", "remove", "opendesign"]);
});

it("passes only the intended account names to agent children and fills missing names from the OS", async t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  const home = mkdtempSync(join(tmpdir(), "agent-"));
  const script = join(home, "identity.cjs");
  writeFileSync(script, `
    const { USER, LOGNAME, USERNAME } = process.env;
    process.stdout.write(JSON.stringify({ USER, LOGNAME, USERNAME, leaked: "FIXTURE_PRIVATE_KEY" in process.env }));
  `, { mode: 0o600 });
  const probe = async (agent, names) => {
    process.env = { SystemRoot: original.SystemRoot, FIXTURE_PRIVATE_KEY: "fixture-only", ...names };
    const program = { agent, file: process.execPath, target: process.execPath, script };
    return JSON.parse(await runAgent(program, home, home, "version", new AbortController().signal));
  };
  const windows = process.platform === "win32";
  assert.deepEqual(await probe("claude", { USER: "term-user", LOGNAME: "term-login", USERNAME: "win-user" }), {
    USER: "term-user", LOGNAME: "term-login", ...(windows && { USERNAME: "win-user" }), leaked: false,
  });
  const name = userInfo().username;
  assert.deepEqual(await probe("codex", {}), {
    USER: name, LOGNAME: name, ...(windows && { USERNAME: name }), leaked: false,
  });
  assert.deepEqual(await probe("claude", { USER: "explicit", LOGNAME: "" }), {
    USER: "explicit", LOGNAME: name, ...(windows && { USERNAME: name }), leaked: false,
  });
});

it("preserves Volta argv[0] and invokes nvm/fnm JS with their own Node", { skip: process.platform === "win32" }, async () => {
  for (const prefix of [".volta", ".nvm/versions/node/v22.12.0", ".local/share/fnm/node-versions/v22.12.0/installation"]) {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "agent-")));
    const bin = join(home, prefix, "bin");
    mkdirSync(bin, { recursive: true });
    const shim = prefix === ".volta";
    if (shim) {
      writeFileSync(join(bin, "volta-shim"), '#!/bin/sh\nprintf "%s" "${0##*/}"\n', { mode: 0o700 });
      symlinkSync("volta-shim", join(bin, "claude"));
    } else {
      const module = join(home, prefix, "lib/node_modules/@anthropic-ai/claude-code");
      mkdirSync(module, { recursive: true });
      writeFileSync(join(module, "cli.js"), 'process.stdout.write("claude")', { mode: 0o600 });
      writeFileSync(join(bin, "node"), '#!/bin/sh\nprintf "%s" "$1"\n', { mode: 0o700 });
    }
    const program = await findAgent("claude", home);
    assert.ok(program);
    assert.equal(program.file, join(bin, shim ? "claude" : "node"));
    const result = await runAgent(program, home, home, "version", new AbortController().signal);
    assert.equal(result, shim ? "claude" : join(home, prefix, "lib/node_modules/@anthropic-ai/claude-code/cli.js"));
  }
});

it("resolves npm nested, hoisted and bundled Codex binaries without a Node shim", () => {
  for (const [platform, arch, triple] of [
    ["linux", "x64", "x86_64-unknown-linux-musl"], ["darwin", "arm64", "aarch64-apple-darwin"],
    ["win32", "x64", "x86_64-pc-windows-msvc"], ["win32", "arm64", "aarch64-pc-windows-msvc"],
  ]) {
    const modules = platform === "win32" ? "C:/Users/Test/AppData/Roaming/npm/node_modules" : "/usr/local/lib/node_modules";
    const files = codexBinaries(modules, platform, arch).map(path => path.replaceAll("\\", "/"));
    const suffix = "/vendor/" + triple + "/bin/codex" + (platform === "win32" ? ".exe" : "");
    const target = "/@openai/codex-" + platform + "-" + arch;
    assert.ok(files.includes(modules + "/@openai/codex/node_modules" + target + suffix));
    assert.ok(files.includes(modules + target + suffix));
    assert.ok(files.includes(modules + "/@openai/codex" + suffix));
  }
});
