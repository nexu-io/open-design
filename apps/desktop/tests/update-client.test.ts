import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { desktopOptions } from "@open-design/desktop-adapters";
import { packagedSource, source } from "../dist/update-source.js";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = {}, dialog = {}, powerMonitor = new EventEmitter(), session = {}, net = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app, powerMonitor, net, session } = await import(native);
const { readUpdate } = await import("../dist/update-network.js");
const { scheduleUpdates } = await import("../dist/update-schedule.js");
hooks.deregister();

it("selects exactly one reviewed source per packaged version", () => {
  for (const n of [1, 2, 3, 4]) assert.deepEqual(packagedSource("1.0.0-beta." + n), source);
  assert.equal(packagedSource("1.0.0-beta.999").url, "https://desktop-updates-test.open-design.ai/next/");
  assert.equal(packagedSource("1.0.0-beta.3").publicKeyPem, source.publicKeyPem);
});

it("uses isolated Chromium requests, refuses redirects and distinguishes proxy, TLS and offline errors", async () => {
  const isolated = {};
  session.fromPartition = (name, options) => {
    assert.equal(name, "desktop-update");
    assert.deepEqual(options, { cache: false });
    return isolated;
  };
  let send;
  net.request = options => {
    assert.equal(options.session, isolated);
    assert.equal(options.redirect, "manual");
    assert.equal(options.credentials, "omit");
    assert.equal(options.headers["Cache-Control"], "no-cache");
    const req = Object.assign(new EventEmitter(), { abort() {}, end() { send(req); } });
    return req;
  };
  const controller = new AbortController();
  const read = () => readUpdate(packagedSource("1.0.0-beta.3").url, controller.signal, assert.fail);
  for (const [event, kind] of [["ERR_CERT_DATE_INVALID", "certificate"], ["ERR_PROXY_AUTH_REQUESTED", "proxy"],
    ["ERR_INTERNET_DISCONNECTED", "offline"]]) {
    send = req => req.emit("error", Error("net::" + event));
    await assert.rejects(read(), { kind });
  }
  send = req => req.emit("response", Object.assign(new EventEmitter(), { statusCode: 407 }));
  await assert.rejects(read(), { kind: "proxy" });
  send = req => req.emit("redirect");
  await assert.rejects(read(), { kind: "redirect" });
  send = () => controller.abort();
  await assert.rejects(read(), { name: "AbortError" });
});

it("coalesces wakes, defers while offline and respects a persisted opt-out on every tick", async t => {
  const root = mkdtempSync(join(tmpdir(), "update-clock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  app.getPath = () => join(root, "profile");
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true });
  const toggle = desktopOptions(root);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0;
  net.isOnline = () => true;
  scheduleUpdates(win, async () => { count++; }, true);
  assert.equal(count, 1);
  await Promise.resolve();
  await Promise.resolve();
  powerMonitor.emit("suspend");
  t.mock.timers.tick(260 * 60000);
  net.isOnline = () => false;
  powerMonitor.emit("resume");
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  net.isOnline = () => true;
  t.mock.timers.tick(29999);
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  assert.equal(count, 2);
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(224 * 60000);
  assert.equal(count, 2);
  t.mock.timers.tick(32 * 60000);
  assert.equal(count, 3);
  await Promise.resolve();
  await Promise.resolve();
  toggle.save({ automaticUpdates: false });
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  assert.equal(count, 3);
  win.emit("closed");
  assert.equal(powerMonitor.listenerCount("resume"), 0);
});
