// Run with Electron after building. No account or external requests.
import { app, session } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
mkdirSync(root, { recursive: true });
app.setPath("appData", root);
const first = !process.argv.includes("--restart");
app.on("ready", () => {
  const profile = session.fromPartition("persist:studio-v1");
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_, done) => done({ cancel: true }));
});
app.once("browser-window-created", (_, win) => {
  const view = win.webContents;
  const profile = view.session;
  void (async () => {
    do { await once(view, "did-finish-load"); } while (!view.getURL().startsWith("data:"));
    assert.ok(win.isVisible());
    assert.ok(view.getURL().startsWith("data:text/html"));
    assert.equal(await view.executeJavaScript("document.querySelector('a').href"), "https://open-design.ai/studio/");
    assert.equal(await view.executeJavaScript("typeof require"), "undefined");
    const { isAuthReturn, isStudioSite } = await import("../dist/studio.js");
    assert.ok(isAuthReturn("od://auth/callback?state=test", ["od"]));
    assert.ok(!isAuthReturn("od://auth/../callback", ["od"]));
    assert.ok(!isStudioSite("https://open-design.ai.attacker.invalid/studio/"));
    assert.ok(!isStudioSite("file:///etc/hosts"));
    if (process.env.OD_SHOTS) {
      const png = (await win.capturePage()).toPNG();
      writeFileSync(join(process.env.OD_SHOTS, "recovery.png"), png);
    }
    const url = "https://fixture.invalid";
    if (first) {
      await profile.cookies.set({ url, name: "fixture", value: "persist", expirationDate: Date.now()/1000 + 300 });
    } else {
      assert.equal((await profile.cookies.get({ url, name: "fixture" }))[0]?.value, "persist");
    }
    console.log("PASS", process.versions.electron, first ? "launch" : "restart", "offline recovery and navigation policy");
    win.close();
  })().catch(error => { console.error(error); app.exit(1); });
});
app.on("quit", () => console.log("quit"));
await import("../dist/electron.js");
