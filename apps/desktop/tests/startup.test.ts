import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";

const native = "data:text/javascript,export const app = {}, dialog = {};";
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app } = await import(native);
const { startDesktop } = await import("../dist/startup-storage.js").finally(() => hooks.deregister());

const feature = "CalculateNativeWinOcclusion";
for (const [platform, initial, expected] of [
  ["win32", "", feature],
  ["win32", "One,Two", "One,Two," + feature],
  ["win32", feature + ",Two", feature + ",Two"],
  ["darwin", "", ""],
  ["linux", "", ""],
]) it(`configures native occlusion before ready on ${platform} with '${initial}'`, t => {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  t.after(() => Object.defineProperty(process, "platform", original));
  Object.defineProperty(process, "platform", { ...original, value: platform });
  const switches = initial ? [["disable-features", initial]] : [];
  app.commandLine = {
    getSwitchValue: name => switches.find(([key]) => key === name)?.[1] ?? "",
    removeSwitch: name => {
      assert.equal(name, "disable-features");
      switches.length = 0;
    },
    appendSwitch: (name, value) => switches.push([name, value]),
  };
  app.whenReady = t.mock.fn(() => {
    assert.deepEqual(switches, expected ? [["disable-features", expected]] : []);
  });
  startDesktop(() => app.whenReady());
  assert.equal(app.whenReady.mock.callCount(), 1);
});
