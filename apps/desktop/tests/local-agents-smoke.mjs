// Run in unpackaged Electron with OD_SMOKE_ROOT under a local /home or /Users profile.
import { app, BrowserWindow, dialog, Menu } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
app.setPath("userData", root);
const home = join(root, "fixture");
mkdirSync(join(home, ".codex"), { recursive: true });
const file = join(home, ".claude.json");
writeFileSync(file, "synthetic");
const before = statSync(file);
symlinkSync(".codex", join(home, ".cursor"), "dir");
os.userInfo = () => ({ homedir: home });
syncBuiltinESMExports();
const { attachLocalAgents } = await import("../dist/local-agents.js");
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: true });
  const requests = [];
  win.webContents.session.webRequest.onBeforeRequest(({ url }, done) => {
    requests.push(url);
    done({ cancel: true });
  });
  const runtime = { getState: () => ({ session: { phase: "SignedOut" }, boot: {}, quit: { phase: "Idle" } }) };
  assert.equal(app.isPackaged, false);
  assert.deepEqual(attachLocalAgents(win, false, runtime), []);
  const menu = Menu.buildFromTemplate(attachLocalAgents(win, false, runtime, true));
  Menu.setApplicationMenu(menu);
  const messages = [];
  const result = Promise.withResolvers();
  dialog.showMessageBox = async (_, options) => {
    messages.push(options);
    if (messages.length === 2) result.resolve(options.detail);
    return { response: 1 };
  };
  menu.items[0].click();
  const detail = await Promise.race([result.promise, delay(5000, "timeout")]);
  assert.equal(detail, [
    "Claude Code — Found traces", "Codex — Found traces", "Cursor — Unknown",
    "Windsurf — No traces", "OpenCode — No traces", "Antigravity — No traces",
  ].join("\n"));
  assert.ok(messages.every(m => m.noLink));
  assert.deepEqual(requests, []);
  assert.equal(statSync(file).mtimeMs, before.mtimeMs);
  win.destroy();
  console.log("Local agents smoke passed", detail, "requests=0");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
