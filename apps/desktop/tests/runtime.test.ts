import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { bootstrapDesktopShell } from "../dist/main.js";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "shell-runtime-"));
  const runtime = bootstrapDesktopShell(root);
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  return runtime;
}

it("rejects cyclic structured-clone input with a canonical error", async t => {
  const runtime = fixture(t);
  const rawInput: Record<string, unknown> = {};
  rawInput.self = rawInput;
  const result = await runtime.transport.dispatch("host.info", {
    caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "fixture", docGeneration: 1 },
    origin: "https://apps.open-design.ai", pathname: "/", edgePrivilegeHeader: "studio-v1",
    accountId: null, workspaceId: null, isDrainingAccount: false, rawInput, monotonicNowMs: 1,
  }, runtime.policy);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "INVALID_INPUT");
});

it("finishes shutdown before cleanup and permits repeated calls", t => {
  const runtime = fixture(t);
  let atCleanup;
  runtime.appScope.addCleanup(() => { atCleanup = runtime.getState().quit.phase; });
  runtime.shutdown();
  assert.equal(runtime.getState().quit.phase, "Terminated");
  assert.equal(atCleanup, "Terminated");
  assert.doesNotThrow(() => runtime.shutdown());
});

it("normalizes envelope resolution failures before returning to the caller", async t => {
  const runtime = fixture(t);
  let invoke;
  runtime.transport.bindIpcMain({
    handle(_channel, listener) { invoke = listener; },
    removeHandler() {},
  }, () => { throw new TypeError("invalid payload"); });
  const result = await invoke({}, {});
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_INPUT");
});
