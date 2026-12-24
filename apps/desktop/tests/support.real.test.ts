import assert from "node:assert/strict";
import { it } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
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
