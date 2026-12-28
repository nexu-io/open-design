// Run with an empty OD_SMOKE_ROOT. Exercise native menu state and dialog actions
// with a local stand-in for the separately tested adapter. No Sentry connection.
import { app, BrowserWindow, desktopCapturer, dialog } from "electron";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { desktopMenu } from "../dist/desktop-menu.js";
import { preferencesMenu } from "../dist/preferences.js";
import { TelemetryGate } from "@open-design/desktop-adapters";

const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 540, height: 360, autoHideMenuBar: true });
  await win.loadURL("data:text/html,<title>Desktop Options</title>");
  const calls = [];
  const reports = {
    status: "off",
    async consent(allow) {
      calls.push(allow);
      this.status = allow ? "on" : calls.length === 2 ? "uncertain" : "off";
      return this.status !== "uncertain";
    },
  };
  async function capture(menu, name) {
    if (!process.env.OD_SCREENSHOTS) return;
    menu.popup({ window: win, x: 24, y: 24 });
    await delay(300);
    const [screen] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 800, height: 600 } });
    writeFileSync(join(process.env.OD_SCREENSHOTS, name + ".png"), screen.thumbnail.toPNG());
    menu.closePopup();
    await delay(80);
  }
  const before = preferencesMenu(win, false, false, TelemetryGate.desktop(root, true, "1.0.0", false, "opendesign-unified", () => true)).submenu;
  assert.equal(before.items.some(item => item.label === "Share crash and stability reports"), false);
  assert.deepEqual(before.items.slice(3).map(item => item.type === "separator" ? "-" : item.label), [
    "-", "Desktop language (after restart)", "Download location",
    "Automatically check for updates", "Confirm before quitting",
  ]);
  await capture(before, "no-destination");
  const options = preferencesMenu(win, false, false, reports);
  for (const platform of ["darwin", "win32"]) {
    const [top] = desktopMenu(platform, false, assert.fail, assert.fail, [], [options]);
    if (platform === "win32") assert.equal(top.label, "File");
    assert.ok(top.submenu.includes(options));
  }
  const menu = options.submenu;
  const item = menu.items[3];
  assert.equal(item.checked, false);
  await capture(menu, "configured-off");
  let choice = 0;
  let prompts = 0, warnings = 0;
  dialog.showMessageBox = async (_win, options) => {
    if (options.type === "warning") {
      warnings++;
      assert.match(options.message, /may resume after restart/);
      return { response: 0 };
    }
    prompts++;
    assert.equal(options.defaultId, 0);
    assert.match(options.detail, /download and upgrade outcomes/);
    assert.match(options.detail, /up to 8 code frames/);
    assert.match(options.detail, /Sentry sees your IP/);
    assert.match(options.detail, /refly-ai\/open-design-web/);
    assert.match(options.detail, /pending confirmation/);
    return { response: choice };
  };
  item.click();
  await delay(40);
  assert.equal(prompts, 1);
  assert.equal(calls.length, 0);
  choice = 1;
  item.click();
  await delay(40);
  assert.equal(item.checked, true);
  await capture(menu, "configured-on");
  item.click();
  await delay(40);
  assert.equal(warnings, 1);
  assert.equal(item.checked, false);
  assert.match(item.label, /Retry/);
  await capture(menu, "retry");
  item.click();
  await delay(40);
  assert.equal(reports.status, "off");
  assert.deepEqual(calls, [true, false, false]);
  console.log("PASS no destination, default off, cancel, consent, restart warning and retry");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
