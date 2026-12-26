import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { app, cleanDocument, dialog, pair, studio } from "./account-fixture.ts";

const budget = { timeout: 7000 };
for (const action of ["close", "switch"]) for (const replace of [false, true]) {
  it(`asks about the latest download before ${action}, replacement=${replace}`, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents;
    cleanDocument(view, true);
    let reads = 0, cancelled = 0, arrived = false, enabled = true;
    f.first.setEnabled = value => { enabled = value; };
    const start = () => f.download(() => cancelled++, f.first);
    const old = replace ? start() : undefined;
    const execute = view.executeJavaScriptInIsolatedWorld;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      if (scripts[0].code.includes("editRevision") && ++reads === (action === "close" ? 2 : 3)) {
        await tick();
        old?.emit("done", {}, "completed");
        start();
        arrived = true;
      }
      return execute(world, scripts);
    };
    const prompts = [];
    dialog.showMessageBoxSync = (_, options) => {
      if (!options.noLink) return 1;
      prompts.push([arrived, options.message]);
      return arrived ? options.cancelId : 1;
    };
    if (action === "switch") {
      app.candidate = { accountId: "B", commit: assert.fail };
      f.second.webContents.emit("will-navigate", { url: studio + "auth/login", preventDefault() {} });
    } else f.first.emit("close", { preventDefault() {} });
    for (let i = 0; i < 6; i++) await tick();
    assert.equal(arrived, true);
    assert.deepEqual(prompts, [[true, "1 download still pending."]]);
    assert.equal(cancelled, 0);
    assert.equal(enabled, true);
    assert.ok(!f.first.isDestroyed() && !f.second.isDestroyed());
    assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  });
}

for (const action of ["close", "quit", "flush", "cancel", "new document", "watch and read fail"]) {
  it("offers an explicit choice on repeated edit vetoes: " + action, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents;
    cleanDocument(view);
    cleanDocument(f.second.webContents);
    const execute = view.executeJavaScriptInIsolatedWorld;
    let revision = 0, watch;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      const { code } = scripts[0];
      if (action === "flush" && code.includes("watchLeave")) {
        watch = Promise.withResolvers();
        return watch.promise;
      }
      if (action === "watch and read fail" && (code.includes("watchLeave") || (code.includes("editRevision") && revision++))) {
        throw Error("unavailable");
      }
      if (action !== "flush" && code.includes("editRevision")) return ++revision;
      return execute(world, scripts);
    };
    if (action === "flush") view.session.cookies.flushStore = async () => { watch?.resolve(true); await tick(); };
    const prompts = [];
    dialog.showMessageBoxSync = (_, options) => { prompts.push(options); return action === "cancel" ? options.cancelId : 1; };
    const quit = action === "quit" || action === "flush";
    const request = async () => {
      if (quit) f.quit();
      else f.first.emit("close", { preventDefault() {} });
      await tick(); await tick(); await tick();
    };
    await request();
    if (action !== "watch and read fail") {
      assert.ok(!f.first.isDestroyed());
      assert.equal(prompts.length, 0);
      assert.equal(f.runtime.getState().quit.phase, "Idle");
      if (action === "new document") view.emit("did-navigate", {}, view.getURL(), 200);
      await request();
      if (action === "new document") {
        assert.equal(prompts.length, 0);
        assert.ok(!f.first.isDestroyed());
        return;
      }
    }
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].cancelId, 0);
    assert.equal(prompts[0].buttons[1], action === "watch and read fail" ? "Force close" : "Discard and leave");
    assert.equal(f.first.isDestroyed(), action !== "cancel");
    assert.equal(f.second.isDestroyed(), quit);
  });
}
