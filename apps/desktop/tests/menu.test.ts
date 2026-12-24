import assert from "node:assert/strict";
import { it } from "node:test";
import { desktopMenu } from "../dist/desktop-menu.js";

for (const mac of [true, false]) {
  it(`builds the ${mac ? "macOS" : "Windows"} menu with guarded navigation and native window actions`, () => {
    const actions = [];
    const menu = desktopMenu(mac ? "darwin" : "win32", !mac, () => actions.push("login"),
      action => actions.push(action), [{ label: "Diagnostics" }], [{ label: "Preferences" }]);
    assert.deepEqual(menu.map(item => item.label), mac
      ? ["OpenDesign", "File", "Edit", "View", "Go", "Window", "Help"]
      : ["文件", "编辑", "显示", "前往", "窗口", "帮助"]);
    const account = menu[0].submenu;
    assert.ok(account.some(item => item.role === "quit"));
    assert.ok(account.some(item => item.label === "Preferences"));
    assert.ok(menu.at(-1).submenu.some(item => item.label === "Diagnostics"));
    const items = menu.flatMap(item => item.submenu ?? []);
    assert.ok(!items.some(item => /reload|devtools/i.test(item.role)));
    for (const role of ["close", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen"]) {
      assert.ok(items.some(item => item.role === role && item.accelerator));
    }
    for (const [id, accelerator] of Object.entries({
      new: "CmdOrCtrl+N", settings: "CmdOrCtrl+,", reload: "CmdOrCtrl+R",
      back: mac ? "Cmd+[" : "Alt+Left", forward: mac ? "Cmd+]" : "Alt+Right",
      help: mac ? "Cmd+Shift+/" : "F1",
    })) {
      const item = items.find(item => item.id === id);
      assert.equal(item.accelerator, accelerator);
      item.click();
      assert.equal(actions.pop(), id);
    }
  });
}
