// A real modal sheet on a local Electron window. Observe the native call, then abort after display.
import assert from "node:assert/strict";
import { join } from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import { loopback } from "../../../update-source.mjs";
import { checkForUpdate } from "../../../../dist/updater.js";

app.setPath("userData", process.cwd());
await app.whenReady();
const win = new BrowserWindow({ width: 720, height: 480 });
await win.loadURL("data:text/html,OpenDesign");
const feed = await loopback(Buffer.from("test"), "1.0.0-beta.3");
const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.2" };
const runtime = {
  policy: { revokedShellVersions: [] }, dataRootDir: join(process.cwd(), "smoke-profile/unified-v1"),
  getState: () => ({ boot: {}, quit: { phase: "Idle" }, session: { phase: "SignedOut" }, updater: { effectiveArch: process.arch } }),
  dispatch() {},
};
const show = dialog.showMessageBox.bind(dialog);
let displayed = false;
dialog.showMessageBox = async (parent, options) => {
  assert.match(options.message, /move.*Applications|移到「应用程序」/);
  assert(!options.message.includes(process.cwd()));
  const controller = new AbortController();
  const timer = setTimeout(() => { displayed = true; controller.abort(); }, 1200);
  try { return await show(parent, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
};
try {
  await checkForUpdate(win, runtime, {}, feed.source, target, assert.fail, true);
  assert(displayed && feed.requests() === 1);
  console.log("OD_DIALOG_OK");
} finally { feed.close(); win.destroy(); app.quit(); }
