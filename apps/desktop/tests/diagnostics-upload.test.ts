import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = { getPath: () => "fixture/profile" }, dialog = {}, session = {}, powerMonitor = {};
  export const Menu = { buildFromTemplate: items => Object.assign(new EventEmitter(), { items }) };
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { diagnosticPrompts } = await import("../dist/diagnostic-prompts.js");
const { diagnosticsDisabled, preferencesMenu } = await import("../dist/preferences.js").finally(() => hooks.deregister());
const { dialog } = await import(native);

for (const zh of [false, true]) {
  it("shows disclosure before sending, respects veto and requires Send once in " + (zh ? "zh" : "en"), async () => {
    const win = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, isEnabled: () => true, isVisible: () => true, isFocused: () => true,
    });
    let response = 0;
    const messages = [];
    dialog.showMessageBox = async (_, options) => { messages.push(options); return { response }; };
    const { attach, host } = diagnosticPrompts();
    attach(win, zh);
    const notice = host.notice(false);
    assert.equal(messages.length, 0);
    win.emit("show");
    assert.ok(await notice);
    assert.equal(messages[0].defaultId, 0);
    assert.equal(messages[0].cancelId, 1);
    assert.equal(messages[0].buttons[1], zh ? "关闭" : "Turn off");
    assert.match(messages[0].detail, zh ? /输入文字/ : /typed text/);
    assert.equal(await host.notice(true), false);
    response = 1;
    assert.equal(await host.notice(false), false);
    const controller = new AbortController();
    for (const [i, decision] of ["decline", "accept", "ignore"].entries()) {
      response = i;
      assert.equal(await host.ask(controller.signal), decision);
      assert.equal(messages.at(-1).defaultId, 0);
      assert.equal(messages.at(-1).cancelId, 2);
    }
    controller.abort();
    assert.equal(await host.ask(controller.signal), "ignore");
    const reports = {
      status: "on", upload: async () => "ABCD2345",
      async consent(allow) { this.status = allow ? "on" : "off"; return true; },
    };
    const menu = preferencesMenu(win, zh, false, reports).submenu;
    const upload = menu.items.find(item => item.label === (zh ? "立即上传诊断日志" : "Upload diagnostics now"));
    await upload.click();
    assert.match(messages.at(-1).detail, /ABCD2345/);
    const toggle = menu.items[3];
    await toggle.click(toggle);
    assert.equal(upload.enabled, false);
    win.emit("closed");
  });
}

it("honors either desktop veto independently", () => {
  assert.equal(diagnosticsDisabled({}), false);
  for (const key of ["DO_NOT_TRACK", "OD_TELEMETRY_DISABLED"]) {
    assert.equal(diagnosticsDisabled({ [key]: "1" }), true);
    assert.equal(diagnosticsDisabled({ [key]: "0" }), false);
  }
});
