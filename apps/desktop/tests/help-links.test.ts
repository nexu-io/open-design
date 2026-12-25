import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

const electron = "data:text/javascript," + encodeURIComponent(`
  export const app = {}, dialog = {}, shell = {}, net = {}, BrowserWindow = {}, session = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { shell, dialog } = await import(electron);
const { supportMenu } = await import("../dist/support-menu.js");
hooks.deregister();

it("opens only fixed Help links and keeps browser failures and invite parameters private", async () => {
  const opened: URL[] = [], errors: string[] = [];
  shell.openExternal = async raw => { opened.push(new URL(raw)); throw Error(raw); };
  dialog.showErrorBox = (_, message) => errors.push(message);
  for (const zh of [false, true]) {
    const menu = supportMenu({ isDestroyed: () => false }, zh, {});
    assert.ok(!menu.some(entry => /日志目录|logs folder/i.test(entry.label)));
    for (const label of zh ? ["更新日志", "提交反馈", "加入飞书群", "加入 Discord"] :
      ["Release notes", "Send feedback", "Join Feishu group", "Join Discord"]) {
      menu.find(entry => entry.label === label).click();
    }
    await tick();
    assert.deepEqual(opened.splice(0).map(url => url.hostname === "applink.feishu.cn" ? url.origin : url.href), [
      "https://github.com/nexu-io/open-design/releases", "https://github.com/nexu-io/open-design/issues/new",
      "https://applink.feishu.cn", "https://discord.com/invite/M7NnHS9gNa",
    ]);
    assert.deepEqual(errors.splice(0), Array(4).fill(zh ? "无法打开默认浏览器。" : "Could not open the default browser."));
  }
});
