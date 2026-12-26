import { app, BrowserWindow, screen, session } from "electron";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createWindowState } from "../../../dist/window-state.js";
import { recoveryPage } from "../../../dist/studio.js";
import { studioCause } from "../../../dist/studio-recovery.js";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
let step = "startup";
app.whenReady().then(async () => {
  if (process.env.OD_TRANSLATED === "1") {
    assert.equal(process.arch, "x64");
    assert.ok(app.runningUnderARM64Translation);
  }
  const win = new BrowserWindow({ show: false });
  createWindowState(root)(win);
  win.show();
  const zh = process.env.OD_TEST_LOCALE.startsWith("zh");
  for (const [code, expected] of [[-201, /系统日期|system date/i], [-202, /网站证书|site certificate/i],
    [-105, /网络连接|connection/i], [-130, /代理|proxy/i], [407, /代理|proxy/i]]) {
    step = "recovery";
    await win.loadURL(recoveryPage(zh, false, false, studioCause(code)));
    const page = await win.webContents.executeJavaScript(`(() => {
      const link = document.querySelector("a");
      const box = link.getBoundingClientRect();
      return { text: document.querySelector("p").innerText, action: link.innerText,
        visible: box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth };
    })()`);
    assert.match(page.text, expected);
    assert.equal(page.action, zh ? "重试" : "Try again");
    assert.ok(page.visible && win.isVisible());
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    assert.ok(bounds.y >= area.y - 8 && bounds.y + 36 < area.y + area.height);
  }
  step = "proxy";
  const proxy = createServer((req, res) => { res.end(req.url === "http://env.invalid/" ? "local" : "wrong"); });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const profile = session.fromPartition("env-proxy");
  await profile.setProxy({ mode: "fixed_servers", proxyRules: "127.0.0.1:" + proxy.address().port });
  assert.equal(await (await profile.fetch("http://env.invalid/")).text(), "local");
  proxy.close();
  console.log("PASS DISPLAY_OK");
  app.exit(0);
}).catch(() => { console.log("FAILED " + step); app.exit(1); });
