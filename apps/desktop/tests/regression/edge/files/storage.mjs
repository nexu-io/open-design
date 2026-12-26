import * as fs from "node:fs";
import { join, dirname } from "node:path";
import { gunzipSync } from "node:zlib";
import { SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64 } from "../../../../dist/demo.js";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { check, hash, junction } from "./probes.mjs";
import { armStartup, initialState } from "../../../../dist/startup.js";
import { probeFolder } from "../../../../dist/download-folder.js";
import { checkDestination } from "../../../../dist/storage-check.js";
import {
  initializeDesktopDataLayout,
  resolveAccountDbPath,
  desktopOptions,
  HardenedSqliteStore,
  changeAgent,
  backupPath,
  recoveryWarning,
  checkBackups,
  exportDiagnosticBundle,
  openLegacy027,
  writeOfflinePackageAtomic,
  readUpdateAttempt,
  cleanUpdateStaging,
} from "@open-design/desktop-adapters";
export async function layout({ root, inside, protect }, segment) {
  const data = inside(join(root, "data", segment));
  const dest = inside(join(root, "downloads", segment));
  fs.mkdirSync(dest, { recursive: true });
  const { manifest } = initializeDesktopDataLayout(data);
  protect(join(dest, "existing.txt"), "prior download");
  protect(join(data, "profile", "existing.txt"), "prior profile");
  const options = desktopOptions(data);
  check((await probeFolder(dest)) === "verified", "writable destination rejected");
  options.save({ directory: dest });
  check(desktopOptions(data).read().directory === dest, "folder lost on restart");
  const a = inside(resolveAccountDbPath(data, "../" + segment));
  const b = inside(resolveAccountDbPath(data, "B"));
  check(a !== b && dirname(dirname(a)) === join(data, "drafts"), "account escaped");
  protect(join(dirname(b), "user.txt"));
  for (const [file, payload] of [
    [a, "unsent"],
    [b, "other"],
  ]) {
    const db = HardenedSqliteStore.open(file);
    try {
      db.saveDraft({ draftId: "one", revision: 1, payloadJson: JSON.stringify(payload), updatedAtMs: 5 });
    } finally {
      db.close();
    }
  }
  options.save({ directory: null });
  check(desktopOptions(data).read().directory === null, "directory reset failed");
  assert.deepEqual(initializeDesktopDataLayout(data).manifest, manifest);
  for (const [file, payload] of [
    [b, "other"],
    [a, "unsent"],
  ]) {
    const db = HardenedSqliteStore.open(file);
    try {
      check(db.getDraft("one")?.payloadJson === JSON.stringify(payload), "wrong draft after restart");
    } finally {
      db.close();
    }
  }
}
export async function diagnostics({ root, protect }) {
  const db = HardenedSqliteStore.open(join(root, "data", "shell.sqlite"));
  const file = join(root, "downloads", "诊断.zip");
  const state = initialState("1.0.0", 0);
  const save = () => exportDiagnosticBundle(file, state, db);
  try {
    const results = await Promise.allSettled([save(), save()]);
    check(
      results.filter((r) => r.status === "fulfilled").length === 1 &&
        results.some((r) => r.reason?.code === "EEXIST"),
      "diagnostic race",
    );
    const bytes = fs.readFileSync(file);
    check(bytes.toString("ascii", 0, 2) === "PK" && !bytes.includes(root), "invalid or unredacted diagnostics");
    const target = join(root, "outside", "copy");
    protect(target);
    fs.linkSync(target, join(root, "downloads", "old.zip"));
    await assert.rejects(exportDiagnosticBundle(join(root, "downloads", "old.zip"), state, db), {
      code: "EEXIST",
    });
  } finally {
    db.close();
  }
}
export async function agent({ root, protect }, suffix = "") {
  const live = join(root, "data", "fixture");
  protect(live, "synthetic");
  const paths = { codex: live, claude: live };
  const temp = backupPath(root, "claude");
  const fixture = join(root, "data", "fixture.json");
  protect(fixture, "{}");
  await assert.rejects(
    changeAgent(
      "claude",
      fixture,
      temp,
      "add",
      false,
      async (command) => {
        check(command === "add" && fs.readFileSync(temp, "utf8") === "{}", "missing backup before local CLI");
        throw Error("fixture CLI failed");
      },
      AbortSignal.timeout(5000),
    ),
    /fixture CLI failed/,
  );
  check(!fs.existsSync(temp), "unchanged backup was not reclaimed");
  const old = backupPath(root, "codex");
  fs.writeFileSync(old, "previous");
  const same = backupPath(root, "codex");
  fs.writeFileSync(same, "synthetic");
  protect(old + ".bak");
  if (suffix) protect(join(dirname(old), "codex-" + suffix + ".bak"));
  check(
    recoveryWarning(root, false, old)?.includes(old) && !recoveryWarning(root, false, old + ".bak"),
    "candidate mismatch",
  );
  const warning = checkBackups(root, paths);
  check(!fs.existsSync(same) && fs.readFileSync(old, "utf8") === "previous" && warning, "wrong backup removed");
  warning.acknowledge();
  check(!checkBackups(root, paths) && fs.existsSync(old), "acknowledgement destroyed backup");
}
export function journal({ root, protect }) {
  protect(join(root, "health-test.json"));
  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-reporter=tap",
      "--test-name-pattern=cannot revive a revoked grant|withdraws independently",
      join(import.meta.dirname, "../../../../../../packages/desktop-adapters/tests/health.real.test.ts"),
    ],
    { timeout: 15000, encoding: "utf8", env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root } },
  );
  check(
    result.status === 0 && /ok \d+ - cannot revive a revoked grant/.test(result.stdout),
    "journal withdrawal regression",
  );
}
export function legacy({ root, protect }) {
  const base = join(root, "apps", "Open Design"),
    ns = "release-stable-win";
  const data = join(base, "namespaces", ns, "data");
  protect(join(data, "projects", "p.demo", "中文", "图.png"), "old canvas");
  fs.writeFileSync(
    join(data, "app.sqlite"),
    gunzipSync(Buffer.from(SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64, "base64")),
  );
  const tree = () =>
    fs
      .readdirSync(data, { recursive: true })
      .sort()
      .map((n) => {
        const p = join(data, n),
          s = fs.statSync(p, { bigint: true });
        return [n, s.mode, s.mtimeNs, s.ino, s.isFile() && hash(fs.readFileSync(p))];
      });
  const before = tree();
  try {
    const pkg = openLegacy027(base, ns, "0.27.4").exportProject("p.demo");
    const dest = join(root, "downloads", "导出.json");
    writeOfflinePackageAtomic(dest, pkg);
    assert.throws(() => writeOfflinePackageAtomic(dest, pkg));
    check(hash(fs.readFileSync(dest)) === pkg.sha256, "offline package changed");
    check(
      Buffer.from(JSON.parse(pkg.bytes).files[0].base64, "base64").toString() === "old canvas",
      "legacy bytes lost",
    );
  } finally {
    assert.deepEqual(tree(), before);
  }
}
export async function folders({ root, protect }) {
  const dir = join(root, "downloads", "gone");
  check((await probeFolder(dir)) === "unavailable", "missing folder accepted");
  protect(dir);
  check((await probeFolder(dir)) === "unavailable", "regular file accepted");
  junction(join(root, "outside"), dir + ".link");
  check((await probeFolder(dir + ".link")) === "unavailable", "junction accepted");
  check((await checkDestination(root, Number.MAX_SAFE_INTEGER)) === "full", "capacity check");
}
export async function readonly({ root }) {
  const dir = join(root, "downloads");
  fs.chmodSync(dir, 0o500);
  try {
    try {
      fs.accessSync(dir, fs.constants.W_OK);
      return { blocked: "host ignores POSIX read-only mode" };
    } catch {}
    check(
      (await probeFolder(dir)) === "unavailable" &&
        ["readonly", "denied"].includes(await checkDestination(dir, 1)),
      "read-only accepted",
    );
  } finally {
    fs.chmodSync(dir, 0o700);
  }
}
export async function recovery({ root, protect }) {
  const file = join(root, "update-recovery.json");
  const record = (next) =>
    JSON.stringify({
      data: { previous: "1.0.0-beta.1", next, pending: true },
      writerVersion: 1,
      minReaderVersion: 1,
    });
  fs.writeFileSync(file, record("1.0.0-beta.2"));
  const old = readUpdateAttempt(root);
  check(old, "wrong recovery candidate");
  fs.renameSync(file, file + ".old");
  protect(file, record("1.0.0-beta.3"));
  await old.acknowledge();
  check(readUpdateAttempt(root)?.next === "1.0.0-beta.3", "stale recovery deleted retry");
}
// Exercise the real interrupted stage, including the creator's receipt.
function interruptedUpdate(dir, startup = false) {
  const boot = new URL("../../../../dist/startup.js", import.meta.url).href;
  const feed = new URL("./updater/feed.js", import.meta.resolve("@open-design/desktop-adapters")).href;
  const script = `
    import { armStartup } from ${JSON.stringify(boot)};
    import { downloadRelease } from ${JSON.stringify(feed)};
    if (${startup}) armStartup(process.argv[1], "1");
    await downloadRelease({ platform: "darwin", sha256: "a".repeat(64), size: 256 },
      new URL("https://example.invalid/"), process.argv[1], new AbortController().signal,
      async (_, __, write) => {
        await write(Buffer.from("interrupted"));
        process.kill(process.pid, "SIGKILL");
      });
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script, dir], { timeout: 10000 });
  check(
    !result.error && (result.signal === "SIGKILL" || (process.platform === "win32" && result.status !== 0)),
    "kill not observed",
  );
  const abandoned = fs.readdirSync(dir).filter((n) => n.startsWith("od-update-"));
  check(abandoned.length === 1, "interrupted stage missing");
  const stage = join(dir, abandoned[0]);
  check(fs.readFileSync(join(stage, "a".repeat(64) + ".zip"), "utf8") === "interrupted", "partial missing");
  return stage;
}
export async function restart({ root, protect }) {
  const dir = join(root, "data");
  const stage = interruptedUpdate(dir, true);
  await cleanUpdateStaging(dir);
  check(!fs.existsSync(stage), "abandoned stage not reclaimed");
  const startup = armStartup(dir, "1");
  check(startup.crashes === 1, "lost crash evidence");
  protect(join(root, "downloads", ".od-download-fake01", "saved.txt"));
  startup.clear();
  check(armStartup(dir, "1").crashes === 0, "crash reset lost");
}

export async function update({ root, protect }) {
  const stage = interruptedUpdate(root);
  await cleanUpdateStaging(root);
  check(!fs.existsSync(stage), "orphan not reclaimed");
  const swapped = interruptedUpdate(root);
  const original = join(swapped, "a".repeat(64) + ".zip");
  fs.renameSync(original, join(root, "saved"));
  protect(original);
  const lookalike = fs.mkdtempSync(join(root, "od-update-"));
  protect(join(lookalike, "a".repeat(64) + ".zip"));
  const second = fs.mkdtempSync(join(root, "od-update-"));
  protect(join(second, "draft"));
  protect(join(second, "b".repeat(64) + ".exe"));
  junction(join(root, "outside"), join(second, "alias"));
  await cleanUpdateStaging(root);
}
export async function instances({ root }) {
  const { spawn } = await import("node:child_process");
  const dir = join(root, "data");
  const mod = import.meta.resolve("@open-design/desktop-adapters");
  const file = join(dir, "shared.sqlite");
  HardenedSqliteStore.open(file).close();
  const script =
    "import {HardenedSqliteStore as Store} from " +
    JSON.stringify(mod) +
    ';const db=Store.open(process.argv[1]);db.saveDraft({draftId:process.argv[2],revision:1,payloadJson:"{}",updatedAtMs:1});db.close()';
  const ids = ["A", "B"];
  const results = await Promise.all(
    ids.map(
      (id) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, ["--input-type=module", "-e", script, file, id], {
            stdio: "ignore",
            timeout: 15000,
          });
          child.once("error", () => resolve(false));
          child.once("exit", (code) => resolve(code === 0));
        }),
    ),
  );
  const db = HardenedSqliteStore.open(file);
  try {
    check(
      results.every(Boolean) && ids.every((id) => db.getDraft(id)?.payloadJson === "{}"),
      "concurrent draft lost",
    );
  } finally {
    db.close();
  }
}

export async function startup({ root, protect }, mode) {
  const { app, dialog, startDesktop } = await import("./native.mjs");
  const { configureDesktopPaths } = await import("../../../../dist/startup.js");
  const data = join(root, "data");
  const folder = join(data, "unified-v1");
  let prompt, exit;
  app.getPath = () => data;
  app.whenReady = () => Promise.resolve();
  app.exit = (code) => {
    exit = code;
  };
  app.isReady = () => false;
  app.setPath = () => {};
  dialog.showMessageBoxSync = (options) => {
    prompt = options;
    return 1;
  };
  if (mode === "file") protect(folder);
  else fs.chmodSync(data, 0o500);
  try {
    if (mode !== "file") {
      try {
        fs.accessSync(data, fs.constants.W_OK);
        return { blocked: "host ignores POSIX read-only mode" };
      } catch {}
    }
    try {
      startDesktop(() => configureDesktopPaths(app));
    } catch (e) {
      throw Error("no recovery prompt for " + e.code);
    }
    await new Promise((resolve) => setImmediate(resolve));
    check(
      exit === 1 && prompt?.detail && prompt.buttons.length > 1 && !JSON.stringify(prompt).includes(root),
      "missing safe startup guidance",
    );
  } finally {
    if (mode !== "file") fs.chmodSync(data, 0o700);
  }
  if (mode !== "file") {
    const retry = configureDesktopPaths(app);
    check(
      initializeDesktopDataLayout(retry).manifest.layoutVersion === 1,
      "retry failed after permission restored",
    );
  }
}
export function corrupt({ root, protect }) {
  const file = join(root, "data", "shell-state.sqlite");
  const bytes = Buffer.alloc(8192, 65);
  fs.writeFileSync(file, bytes);
  protect(join(root, "data", "quarantine-old", "draft.txt"));
  const store = HardenedSqliteStore.open(file);
  try {
    const path = store.openReport.quarantinedFromPath;
    check(path && fs.readFileSync(path).equals(bytes), "corrupt original not retained");
    store.saveDraft({ draftId: "retry", revision: 1, payloadJson: "{}", updatedAtMs: 1 });
  } finally {
    store.close();
  }
  const retry = HardenedSqliteStore.open(file);
  try {
    check(retry.getDraft("retry")?.revision === 1, "draft missing after repair");
  } finally {
    retry.close();
  }
}

export async function recursive({ root, inside }, primitive) {
  const parent = inside(join(root, "temp", "owned"));
  fs.mkdirSync(parent);
  junction(join(root, "outside"), join(parent, "nested"));
  if (primitive === "rmSync") fs.rmSync(parent, { recursive: true, force: true });
  else await fs.promises.rm(parent, { recursive: true, force: true });
  check(!fs.existsSync(parent), "owned tree still present");
}
