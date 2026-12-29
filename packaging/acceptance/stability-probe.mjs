// Dedicated disposable test app. Public packaging rejects this entry.
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertNever } from "@open-design/desktop-core";
import { attachReportEvents } from "./dist/window-health.js";
import { startReports } from "./node_modules/@open-design/desktop-adapters/dist/telemetry/reporting.js";
import { envelope } from "./node_modules/@open-design/desktop-adapters/dist/telemetry/sentry.js";
import { ingestHost, projectId } from "./node_modules/@open-design/desktop-adapters/dist/telemetry/destination.js";

const mode = process.argv.at(-1);
const root = join(process.cwd(), "profile");
assert.ok(["controls", "renderer", "main"].includes(mode));
assert.equal(readFileSync("stability-probe", "utf8"), mode);
mkdirSync(root);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.setPath("crashDumps", root);
app.disableHardwareAcceleration();
const product = "opendesign-unified";
const platform = process.platform === "win32" ? "win32" : "darwin";
let online = true;
const received = [];
async function boot(status) {
  const reports = startReports({ root, product, platform, arch: process.arch, version: app.getVersion(),
    translated: false, testBuild: true, packaged: true, online: () => online },
  { product, channel: "test", purpose: "stability-v2", host: ingestHost, project: projectId,
    publicKey: "0".repeat(32), codeFrames: true, discardOffline: true, hourlyLimit: 10 },
  async (_, packet) => {
    received.push(envelope(packet, "test"));
    return { status: 200, retryAfterMs: 0 };
  });
  while (reports.status === "loading") await delay(10);
  assert.equal(reports.status, status);
  return reports;
}
function keys(object, ...allowed) {
  assert.deepEqual(Object.keys(object).sort(), allowed.sort());
}
function checkEvent(wire) {
  assert.doesNotMatch(wire, /https?:|file:|\\|Unhandled discriminated|stability-probe|\.map\b|\.dmp\b/i);
  const lines = wire.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(lines.length, 3);
  const [header, item, event] = lines;
  assert.deepEqual(header, { event_id: event.event_id });
  assert.deepEqual(item, { type: "event" });
  const kind = mode + ".crashed";
  const version = app.getVersion();
  keys(event, "event_id", "timestamp", "release", "environment", "dist", "platform", "tags", "fingerprint",
    "sdk", "user", "message", "level", ...(mode === "main" ? ["exception", "debug_meta"] : []));
  assert.match(event.event_id, /^[a-f0-9]{32}$/);
  assert.equal(new Date(event.timestamp).toISOString(), event.timestamp);
  assert.equal(event.release, (platform === "darwin" ? "od-mac@" : "od-win@") + version);
  assert.equal(event.environment, "test-" + process.arch);
  assert.equal(event.dist, process.arch);
  assert.equal(event.platform, "javascript");
  assert.equal(event.message, kind);
  assert.equal(event.level, mode === "main" ? "fatal" : "error");
  assert.deepEqual(event.tags, { product_domain: "design", surface: "desktop", version, channel: "test", platform });
  assert.deepEqual(event.sdk, { name: "opendesign.desktop", version: "1", settings: { infer_ip: "never" } });
  assert.deepEqual(event.user, { geo: { region: "withheld" } });
  assert.deepEqual(event.fingerprint, ["desktop", version, kind]);
  if (mode !== "main") return;
  const file = "node_modules/@open-design/desktop-core/dist/reducer/types.js";
  const [frame] = event.exception.values[0].stacktrace.frames;
  assert.deepEqual(event.exception, { values: [{ type: kind, stacktrace: { frames: [frame] } }] });
  keys(frame, "filename", "abs_path", "function", "lineno", "colno");
  assert.equal(frame.filename, file);
  assert.equal(frame.abs_path, file);
  assert.equal(frame.function, "assertNever");
  assert.ok(Number.isInteger(frame.lineno) && frame.lineno > 0 && Number.isInteger(frame.colno) && frame.colno > 0);
  const id = readFileSync(new URL(file, import.meta.url), "utf8").match(/debugId=([a-f0-9-]{36})/)[1];
  assert.deepEqual(event.debug_meta, { images: [{ type: "sourcemap", code_file: file, debug_id: id }] });
}

async function controls(reports) {
  reports.record("renderer.crashed");
  assert.ok(await reports.consent(true));
  online = false;
  reports.record("gpu.oom");
  assert.ok(await reports.finish(true));
  const saved = () => JSON.parse(readFileSync(join(root, "health-test.json"), "utf8")).data;
  assert.equal(saved().queue.length, 0);
  assert.equal(saved().current, null);
  online = true;
  const resumed = await boot("on");
  assert.equal(saved().queue.length, 0);
  assert.ok(await resumed.consent(false));
  resumed.record("renderer.crashed");
  assert.ok(await resumed.finish(true));
  const off = await boot("off");
  off.record("main.crashed");
  assert.ok(await off.finish(false));
  assert.equal(saved().queue.length, 0);
  assert.equal(saved().budget.requests, 0);
  assert.equal(received.length, 0);
}

async function run() {
  const reports = await boot("off");
  if (mode === "controls") return controls(reports);
  assert.ok(await reports.consent(true));
  attachReportEvents(app, reports);
  if (mode === "renderer") {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await win.loadURL("data:text/html,<title>Probe</title>");
    win.webContents.forcefullyCrashRenderer();
  } else {
    // Suppress Electron's modal error box in this disposable app only.
    process.removeAllListeners("uncaughtException");
    process.once("uncaughtException", () => {});
    setImmediate(() => assertNever(0));
  }
  while (!received.length) await delay(10);
  assert.ok(await reports.finish(false));
  assert.equal(received.length, 1);
  checkEvent(received[0]);
}

setTimeout(() => app.exit(2), 15000);
app.whenReady().then(run).then(() => {
  writeFileSync("checked", mode, { flag: "wx" });
  if (mode === "main") process.crash();
  app.exit(0);
}).catch(() => app.exit(1));
