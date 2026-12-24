import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { desktopMenu } from "../dist/desktop-menu.js";

for (const mac of [true, false]) {
  it(`builds the ${mac ? "macOS" : "Windows"} menu with guarded navigation and native window actions`, () => {
    const actions = [];
    const options = mac ? "Desktop Options" : "桌面选项";
    const menu = desktopMenu(mac ? "darwin" : "win32", !mac, () => actions.push("login"),
      action => actions.push(action), [{ label: "Diagnostics" }], [{ label: options }]);
    assert.deepEqual(menu.map(item => item.label), mac
      ? ["OpenDesign", "File", "Edit", "View", "Go", "Window", "Help"]
      : ["文件", "编辑", "显示", "前往", "窗口", "帮助"]);
    const account = menu[0].submenu;
    assert.ok(account.some(item => item.role === "quit"));
    assert.ok(account.some(item => item.label === options));
    assert.ok(menu.at(-1).submenu.some(item => item.label === "Diagnostics"));
    const items = menu.flatMap(item => item.submenu ?? []);
    assert.ok(!items.some(item => /reload|devtools/i.test(item.role)));
    for (const role of ["close", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"]) {
      assert.ok(items.some(item => item.role === role && item.accelerator));
    }
    for (const [id, accelerator] of Object.entries({
      new: "CmdOrCtrl+N", settings: "CmdOrCtrl+,", reload: "CmdOrCtrl+R",
      back: mac ? "Cmd+[" : "Alt+Left", forward: mac ? "Cmd+]" : "Alt+Right",
      help: mac ? undefined : "F1",
    })) {
      const item = items.find(item => item.id === id);
      assert.equal(item.accelerator, accelerator);
      item.click();
      assert.equal(actions.pop(), id);
    }
  });
}

it("keeps desktop options distinct from web settings in both macOS application menus", async () => {
  const native = "data:text/javascript," + encodeURIComponent(`
    import { EventEmitter } from "node:events";
    export const app = {}, dialog = {}, powerMonitor = {};
    export const Menu = { buildFromTemplate: items => Object.assign(new EventEmitter(), { items }) };
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "electron") return { url: native, shortCircuit: true };
      return next(name, context);
    },
  });
  const { preferencesMenu } = await import("../dist/preferences.js").finally(() => hooks.deregister());
  for (const zh of [false, true]) {
    const win = new EventEmitter();
    const options = preferencesMenu(win, zh, false);
    const [app] = desktopMenu("darwin", zh, () => {}, () => {}, [], [options]);
    const labels = app.submenu.map(item => item.label).filter(Boolean);
    assert.equal(new Set(labels).size, labels.length);
    assert.equal(options.label, zh ? "桌面选项" : "Desktop Options");
    assert.deepEqual(labels.filter(label => /^(Preferences|偏好设置|Settings…|设置…)$/.test(label)),
      [zh ? "设置…" : "Settings…"]);
    win.emit("closed");
  }
});
