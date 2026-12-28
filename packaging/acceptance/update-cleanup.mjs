// Run in Electron. Exercise the real journal worker and shutdown coordinator.
import { app, BrowserWindow, dialog } from "electron";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../../apps/desktop/dist/main.js";
import { configureDesktopPaths } from "../../apps/desktop/dist/startup.js";
import { attachQuit } from "../../apps/desktop/dist/quit.js";
import { checkForUpdate } from "../../apps/desktop/dist/updater.js";
import { loopback } from "../../apps/desktop/tests/update-source.mjs";
import { startReports } from "../../packages/desktop-adapters/dist/telemetry/reporting.js";
import { ingestHost, projectId } from "../../packages/desktop-adapters/dist/telemetry/destination.js";

assert.ok(process.argv.some(arg => arg === "--user-data-dir=" + app.getPath("userData")));
const root = configureDesktopPaths(app);
const exit = app.exit.bind(app);
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const win = new BrowserWindow({ show: false });
  setTimeout(() => exit(1), 15000);
  const product = "opendesign-unified";
  const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.4" };
  const next = "1.0.0-beta.5";
  const feed = await loopback(Buffer.from(next), next);
  const reports = startReports({ root, product, ...target, packaged: true, translated: false, testBuild: true, online: () => true },
    { product, channel: "test", host: ingestHost, project: projectId, purpose: "stability-v2", publicKey: "0".repeat(32) },
    async () => ({ status: 200, retryAfterMs: 0 }));
  runtime.reports = reports;
  for (let i = 0; i < 200 && reports.status === "loading"; i++) await delay(20);
  assert.ok(await reports.consent(true));
  let installed = false;
  const quit = attachQuit(win, runtime, {
    directCount: 0, closing: false, children: new Set(),
    disposeFeedback() { this.pending = Promise.reject(Error("cleanup failed after restart commit")); },
  }, { async settle() {}, resume() {} });
  await win.loadURL("data:text/html,<textarea></textarea>");
  dialog.showMessageBox = async () => ({ response: 1 });
  app.exit = code => {
    const data = JSON.parse(readFileSync(join(root, "health-test.json"), "utf8")).data;
    if (code !== 1 || runtime.getState().quit.phase !== "Terminated" || installed || data.handoff ||
        !data.queue.some(packet => packet.kind === "upgrade-cancelled" && packet.targetVersion === next)) {
      console.error("Missing durable cancellation");
      return exit(1);
    }
    console.log("PASS cleanup failure recorded before the journal stopped");
    exit(0);
  };
  await checkForUpdate(win, runtime, quit, feed.source, target, async staged => ({
    async recheck() {}, async install() { installed = true; }, discard: staged.dispose,
  }), false, async () => {});
  feed.close();
}).catch(() => exit(1));
