import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { desktopMenu } from "../dist/desktop-menu.js";

for (const mac of [true, false]) {
  it(`builds the ${mac ? "macOS" : "Windows"} menu with guarded navigation and native window actions`, () => {
    const actions = [];
    const options = mac ? "Desktop Options" : "桌面选项";
    const menu = desktopMenu(mac ? "darwin" : "win32", !mac, other => actions.push(other ? "switch" : "login"),
      action => actions.push(action), [{ label: "Diagnostics" }], [{ label: options }]);
    assert.deepEqual(menu.map(item => item.label), mac
      ? ["OpenDesign", "File", "Edit", "View", "Go", "Window", "Help"]
      : ["文件", "编辑", "显示", "前往", "窗口", "帮助"]);
    const account = menu[0].submenu;
    account.find(item => item.label === (mac ? "Sign in" : "登录")).click({});
    account.find(item => item.label === (mac ? "Switch Account…" : "换账号…")).click({});
    assert.deepEqual(actions.splice(0), ["login", "switch"]);
    assert.ok(account.some(item => item.role === "quit"));
    assert.ok(account.some(item => item.label === options));
    assert.ok(menu.at(-1).submenu.some(item => item.label === "Diagnostics"));
    const items = menu.flatMap(item => item.submenu ?? []);
    assert.ok(!items.some(item => /reload|devtools/i.test(item.role)));
    for (const role of ["close", "resetZoom", "zoomIn", "zoomOut"]) {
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
    export const app = { getPath: () => "fixture/profile" }, dialog = {}, powerMonitor = {};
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

it("leaves the visible full-screen command to AppKit and retains the focused-window shortcut", () => {
  for (const zh of [true, false]) {
    const view = desktopMenu("darwin", zh, () => {}, () => {}, [], [])[3].submenu;
    assert.ok(!view.some(item => item.role === "togglefullscreen"));
    const fullscreen = view.filter(item => item.accelerator === "Ctrl+Cmd+F");
    assert.equal(fullscreen.length, 1);
    const [shortcut] = fullscreen;
    assert.equal(shortcut.visible, false);
    assert.equal(shortcut.acceleratorWorksWhenHidden, true);
    let active = false;
    const win = { isDestroyed: () => false, isFullScreen: () => active, setFullScreen: value => { active = value; } };
    shortcut.click(shortcut, win);
    assert.equal(active, true);
    shortcut.click(shortcut, win);
    assert.equal(active, false);
    shortcut.click(shortcut, undefined);
    shortcut.click(shortcut, { ...win, isDestroyed: () => true });
    assert.equal(active, false);
  }
  const other = desktopMenu("win32", false, () => {}, () => {}, [], [])[2].submenu;
  assert.equal(other.find(item => item.role === "togglefullscreen").accelerator, "F11");
});

it("binds both Mac zoom-in chords to the same role with one visible item", () => {
  for (const zh of [true, false]) {
    const view = desktopMenu("darwin", zh, () => {}, () => {}, [], [])[3].submenu;
    const zoom = view.filter(item => item.role === "zoomIn");
    assert.deepEqual(zoom.map(item => item.accelerator), ["Cmd+=", "Cmd+Shift+="]);
    assert.deepEqual(zoom.filter(item => item.visible !== false).map(item => item.label), [zh ? "放大" : "Zoom In"]);
    assert.equal(zoom[1].acceleratorWorksWhenHidden, true);
  }
  const other = desktopMenu("win32", false, () => {}, () => {}, [], [])[2].submenu;
  assert.deepEqual(other.filter(item => item.role === "zoomIn").map(item => item.accelerator), ["Ctrl+Plus"]);
});

it("localizes macOS roles without changing the English default submenus", () => {
  const menu = desktopMenu("darwin", true, () => {}, () => {}, [], []);
  const roles = items => items.flatMap(item => [
    ...(item.role ? [[item.role, item.label]] : []), ...roles(item.submenu ?? []),
  ]);
  assert.deepEqual(Object.fromEntries(roles(menu[0].submenu)), {
    about: "关于 OpenDesign", services: "服务", hide: "隐藏 OpenDesign", hideOthers: "隐藏其他", unhide: "全部显示", quit: "退出",
  });
  assert.deepEqual(Object.fromEntries(roles(menu[2].submenu)), {
    undo: "撤销", redo: "重做", cut: "剪切", copy: "拷贝", paste: "粘贴", pasteAndMatchStyle: "粘贴并匹配样式",
    delete: "删除", selectAll: "全选", showSubstitutions: "显示替换", toggleSmartQuotes: "智能引号",
    toggleSmartDashes: "智能破折号", toggleTextReplacement: "文本替换", startSpeaking: "开始朗读", stopSpeaking: "停止朗读",
  });
  assert.deepEqual(Object.fromEntries(roles(menu[5].submenu)), { minimize: "最小化", zoom: "缩放", front: "前置全部窗口" });
  const en = desktopMenu("darwin", false, () => {}, () => {}, [], []);
  assert.deepEqual(en[2], { role: "editMenu", label: "Edit" });
  assert.deepEqual(en[5], { role: "windowMenu", label: "Window" });
  assert.deepEqual(en[0].submenu.find(item => item.role === "hide"), { role: "hide" });
});

it("translates Windows Edit and Window without overriding Electron shortcuts", () => {
  const [ , edit, , , window] = desktopMenu("win32", true, () => {}, () => {}, [], []);
  const labels = items => items.map(({ role, type, label, accelerator, click }) => {
    assert.equal(accelerator, undefined);
    assert.equal(click, undefined);
    return type === "separator" ? "-" : [role, label];
  });
  assert.deepEqual(labels(edit.submenu), [
    ["undo", "撤销"], ["redo", "重做"], "-", ["cut", "剪切"], ["copy", "复制"],
    ["paste", "粘贴"], ["delete", "删除"], "-", ["selectAll", "全选"],
  ]);
  assert.deepEqual(labels(window.submenu), [["minimize", "最小化"], ["zoom", "缩放"], ["close", "关闭"]]);
  const en = desktopMenu("win32", false, () => {}, () => {}, [], []);
  assert.deepEqual(en[1], { role: "editMenu", label: "Edit" });
  assert.deepEqual(en[4], { role: "windowMenu", label: "Window" });
});

it("offers explicit last-project continuation from File in both languages", () => {
  for (const zh of [true, false]) {
    let clicked = false;
    const file = desktopMenu("win32", zh, () => {}, () => {}, [], [], () => { clicked = true; })[0];
    const item = file.submenu.find(entry => entry.id === "continue-project");
    assert.equal(item?.label, zh ? "继续上次的项目" : "Continue Last Project");
    item.click();
    assert.ok(clicked);
  }
});
