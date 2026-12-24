import assert from "node:assert/strict";
import { it } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { armStartup } from "../dist/startup.js";
import { bootstrapDesktopShell } from "../dist/main.js";

it("arms before GUI and clears only after a healthy GUI, with built-in policy", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const start = () => bootstrapDesktopShell(root, undefined, { startup: armStartup(root, "test"), route: assert.fail });
  for (let attempt = 0; attempt < 4; attempt++) {
    const runtime = start();
    assert.equal(runtime.policy.source, "built-in");
    assert.equal(runtime.getState().boot.safeModeActive, attempt === 3);
    runtime.dispatch({ type: "BOOT_GUI_HEALTHY", headless: true, monotonicNowMs: 100 });
    runtime.appScope.dispose();
  }
  const safe = start();
  assert.equal(safe.getState().boot.safeModeActive, true);
  safe.dispatch({ type: "BOOT_GUI_HEALTHY", headless: false, monotonicNowMs: 101 });
  safe.appScope.dispose();
  const normal = start();
  assert.equal(normal.getState().boot.consecutiveBootCrashes, 0);
  normal.appScope.dispose();
});

it("replays project links in order only after the requested account hydrates", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "route-")));
  const routed: string[] = [];
  const runtime = bootstrapDesktopShell(root, undefined, {
    startup: armStartup(root, "test"), route: url => routed.push(url),
  });
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId: "owner", monotonicNowMs: 1 });
  for (const source of ["cold", "second-instance"] as const) {
    runtime.dispatch({ type: "DEEPLINK", source, url: "od://studio/project/" + source, monotonicNowMs: 2 });
  }
  assert.deepEqual(routed, []);
  const { hydrationId } = runtime.getState().session;
  runtime.dispatch({ type: "SESSION_HYDRATED", hydrationId, accountId: "owner", outbox: [], monotonicNowMs: 3 });
  assert.deepEqual(routed, ["od://studio/project/cold", "od://studio/project/second-instance"]);
});

for (const [label, bytes] of Object.entries({
  truncated: "{",
  empty: "",
  invalid: JSON.stringify({ minReaderVersion: 1, writerVersion: 1, data: { version: "test", crashes: -1 } }),
  future: JSON.stringify({ minReaderVersion: 2, writerVersion: 2, data: { version: "test", crashes: 42 } }),
})) {
  it(`preserves sentinel bytes (${label}) and counts one incomplete launch`, t => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-damage-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, "boot-sentinel.json");
    writeFileSync(path, bytes);
    const start = () => armStartup(root, "test");
    assert.equal(start().crashes, 1);
    const [backup] = readdirSync(root).filter(name => name.startsWith("boot-sentinel.json.corrupt-"));
    assert.ok(backup);
    assert.equal(readFileSync(join(root, backup), "utf8"), bytes);
    assert.equal(start().crashes, 2);
    const runtime = bootstrapDesktopShell(root, undefined, { startup: start(), route: assert.fail });
    assert.equal(runtime.getState().boot.safeModeActive, true);
    runtime.appScope.dispose();
  });
}

it("continues without writing through a sentinel symlink", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-link-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "other");
  writeFileSync(target, "untouched");
  symlinkSync(target, join(root, "boot-sentinel.json"));
  armStartup(root, "test").clear();
  assert.equal(readFileSync(target, "utf8"), "untouched");
});

it("continues when the sentinel directory is read-only", { skip: process.getuid?.() === 0 || process.platform === "win32" }, t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-readonly-")));
  t.after(() => { chmodSync(root, 0o700); rmSync(root, { recursive: true, force: true }); });
  armStartup(root, "test");
  chmodSync(root, 0o500);
  const attempt = armStartup(root, "test");
  assert.equal(attempt.crashes, 1);
  attempt.clear();
});

for (const history of [0, 2, 3]) {
  it(`three clean exits before first paint preserve ${history} prior crashes`, t => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-quit-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (let i = 0; i < history; i++) armStartup(root, "test");
    for (let launch = 0; launch < 4; launch++) {
      const runtime = bootstrapDesktopShell(root, undefined, { startup: armStartup(root, "test"), route: assert.fail });
      const { safeModeActive, consecutiveBootCrashes } = runtime.getState().boot;
      assert.equal(runtime.shutdown("user-quit"), "complete");
      assert.equal(consecutiveBootCrashes, history);
      assert.equal(safeModeActive, history === 3);
    }
  });
}

it("three pre-paint crashes followed by successful quit still trigger safe mode", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "boot-crash-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const start = () => bootstrapDesktopShell(root, undefined, { startup: armStartup(root, "test"), route: assert.fail });
  for (let launch = 0; launch < 3; launch++) {
    const runtime = start();
    runtime.dispatch({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: Math.round(performance.now()) });
    assert.equal(runtime.shutdown("user-quit"), "complete");
  }
  const fourth = start();
  const { safeModeActive, consecutiveBootCrashes } = fourth.getState().boot;
  fourth.appScope.dispose();
  assert.equal(consecutiveBootCrashes, 3);
  assert.equal(safeModeActive, true);
});
