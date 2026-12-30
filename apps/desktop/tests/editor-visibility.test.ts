import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { app, attachLinks, pair, setup, studio } from "./account-fixture.ts";

function platform(t: TestContext, value: string) {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...original, value });
  t.after(() => Object.defineProperty(process, "platform", original));
}

for (const trigger of ["commit", "failure", "crash", "timeout", "activation", "closed"]) {
  it("reveals a new Windows editor at most once on " + trigger, async t => {
    platform(t, "win32");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = await setup(t);
    const win = f.window(), view = win.webContents;
    assert.equal(win.isVisible(), false);
    const show = t.mock.method(win, "show");
    view.emit("did-fail-load", {}, -105, "", studio, false);
    t.mock.timers.tick(2999);
    assert.equal(show.mock.callCount(), 0);
    switch (trigger) {
      case "commit": view.emit("did-navigate", {}, studio, 200); break;
      case "failure": view.emit("did-fail-load", {}, -105, "", studio, true); break;
      case "crash": view.emit("render-process-gone", {}, { reason: "crashed" }); break;
      case "timeout": t.mock.timers.tick(1); break;
      case "activation":
        attachLinks(false, "opendesign-next")(f.runtime, win, () => true);
        app.emit("second-instance", {}, ["desktop"]);
        break;
      case "closed": win.destroy(); break;
    }
    const expected = trigger === "closed" ? 0 : 1;
    assert.equal(show.mock.callCount(), expected);
    view.emit("did-navigate", {}, studio, 200);
    t.mock.timers.tick(3000);
    assert.equal(show.mock.callCount(), expected);
  });
}

for (const os of ["darwin", "linux"]) {
  it("shows a new editor immediately on " + os, async t => {
    platform(t, os);
    const f = await setup(t);
    assert.ok(f.window().isVisible());
  });
}

it("waits for the new project on Windows", async t => {
  platform(t, "win32");
  const { second } = await pair(t);
  assert.equal(second.isVisible(), false);
  second.webContents.emit("did-navigate", {}, second.webContents.getURL(), 200);
  assert.ok(second.isVisible());
});

it("shows a replacement Windows editor when account recovery commits", async t => {
  platform(t, "win32");
  const f = await setup(t);
  await f.attempt("A");
  const previous = f.window();
  previous.webContents.emit("did-navigate", {}, studio, 200);
  f.runtime.shellStore.loadOutbox = () => { throw Error("storage unavailable"); };
  await f.attempt("B", "recovery");
  const win = f.window();
  assert.notEqual(win, previous);
  assert.equal(win.isVisible(), false);
  win.webContents.emit("did-navigate", {}, win.webContents.getURL(), 200);
  assert.ok(win.isVisible());
});
