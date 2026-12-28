import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { desktopOptions } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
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
const { checkForUpdate } = await import("../dist/updater.js");
hooks.deregister();

it("selects exactly one reviewed source per packaged version", () => {
  for (const n of [1, 2, 3, 4]) assert.deepEqual(packagedSource("1.0.0-beta." + n), source);
  assert.equal(packagedSource("1.0.0-beta.999").url, "https://desktop-updates-test.open-design.ai/next/");
  assert.equal(packagedSource("1.0.0-beta.1000").url, packagedSource("1.0.0-beta.999").url);
  for (const version of ["1.0.0-beta.5", "1.0.0-beta.10", "1.0.1-beta.1"]) {
    assert.deepEqual(packagedSource(version), {
      channel: "beta", url: "https://desktop-updates.open-design.ai/next/", publicKeyPem: source.publicKeyPem,
    });
  }
  assert.equal(packagedSource("1.0.0-beta.3").publicKeyPem, source.publicKeyPem);
});

it("uses isolated Chromium requests, refuses redirects and distinguishes proxy, TLS and offline errors", async () => {
  let onError;
  const isolated = { webRequest: { onErrorOccurred(callback) { onError = callback; } } };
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
  for (const [event, kind] of [["ERR_CERT_DATE_INVALID", "date"], ["ERR_CERT_AUTHORITY_INVALID", "certificate"], ["ERR_PROXY_AUTH_REQUESTED", "proxy"],
    ["ERR_INTERNET_DISCONNECTED", "offline"]]) {
    send = req => {
      req.emit("error", Error("generic failure"));
      onError({ url: source.url, error: "net::" + event });
    };
    await assert.rejects(read(), { kind });
    assert.equal(onError, null);
  }
  send = req => req.emit("response", Object.assign(new EventEmitter(), { statusCode: 407 }));
  await assert.rejects(read(), { kind: "proxy" });
  for (const statusCode of [403, 500]) {
    send = req => req.emit("response", Object.assign(new EventEmitter(), { statusCode }));
    await assert.rejects(read(), { kind: "service" });
  }
  send = req => req.emit("redirect");
  await assert.rejects(read(), { kind: "redirect" });
  const asset = "https://release-assets.githubusercontent.com/fixture";
  function redirect(req, location = asset) {
    req.emit("redirect", 302, "GET", asset, { location: [location] });
  }
  const chunks = [];
  send = req => {
    req.emit("close"); // Electron closes the writable half before the response.
    send = next => next.emit("response", Object.assign(Readable.from([Buffer.of(42)]), { statusCode: 200 }));
    redirect(req);
  };
  await readUpdate(source.url, controller.signal, chunk => { chunks.push(...chunk); });
  assert.deepEqual(chunks, [42]);
  for (const location of [asset.replace(".com", ".com:443"), asset + "#fragment", asset.replace(".com", ".com.invalid"), asset]) {
    send = req => redirect(req, location);
    await assert.rejects(read(), { kind: "redirect" });
  }
  await assert.rejects(readUpdate(packagedSource("1.0.0-beta.999").url, controller.signal, assert.fail), { kind: "redirect" });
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
  const sibling = new EventEmitter();
  scheduleUpdates(sibling, async () => { count += 10; }, false);
  assert.equal(powerMonitor.listenerCount("resume"), 1);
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
  toggle.save({ automaticUpdates: true });
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  assert.equal(count, 13);
  sibling.emit("closed");
  assert.equal(powerMonitor.listenerCount("resume"), 0);
});

it("bounds retries on a connected interface and never overlaps an in-flight check", async t => {
  const root = mkdtempSync(join(tmpdir(), "update-retry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  app.getPath = () => join(root, "profile");
  const win = new EventEmitter();
  net.isOnline = () => true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = Promise.withResolvers();
  let count = 0;
  scheduleUpdates(win, async retry => {
    count++;
    if (count === 1) await pending.promise;
    retry();
  }, true);
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  assert.equal(count, 1);
  pending.resolve();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  for (const delay of [30000, 120000, 600000]) {
    await tick();
    const before = count;
    t.mock.timers.tick(delay - 1);
    assert.equal(count, before);
    t.mock.timers.tick(1);
    assert.equal(count, before + 1);
  }
  await tick();
  t.mock.timers.tick(60 * 60000);
  assert.equal(count, 4);
  win.emit("closed");
});

for (const version of ["1.0.0-beta.3", "1.0.0-beta.5", "1.0.0-beta.999"]) {
  it("retries a stalled manifest on an online interface after 30 seconds: " + version, async t => {
    const root = mkdtempSync(join(tmpdir(), "update-stall-"));
    app.getPath = () => join(root, "profile");
    const runtime = bootstrapDesktopShell(root);
    const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isEnabled: () => true });
    t.after(() => {
      win.emit("closed");
      runtime.shutdown();
      rmSync(root, { recursive: true, force: true });
    });
    net.isOnline = () => true;
    session.fromPartition = () => ({ webRequest: { onErrorOccurred() {} } });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(AbortSignal, "timeout", ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Deadline", "TimeoutError")), ms);
      return controller.signal;
    });
    const started = Promise.withResolvers();
    let requests = 0, aborted = 0;
    net.request = () => {
      const req = Object.assign(new EventEmitter(), {
        abort() { aborted++; },
        end() {
          if (++requests === 1) started.resolve();
          else req.emit("response", Object.assign(new EventEmitter(), { statusCode: 404 }));
        },
      });
      return req;
    };
    const target = { platform: "darwin", arch: process.arch, version };
    scheduleUpdates(win, retry => checkForUpdate(win, runtime, assert.fail, packagedSource(version),
      target, assert.fail, false, assert.fail, retry), true);
    await started.promise;
    t.mock.timers.tick(15000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(aborted, 1);
    t.mock.timers.tick(29999);
    assert.equal(requests, 1);
    t.mock.timers.tick(1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 2);
    t.mock.timers.tick(600000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 2);
  });
}

it("runs a delayed startup check once when another editor registered the timer first", async t => {
  const root = mkdtempSync(join(tmpdir(), "update-delayed-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  app.getPath = () => join(root, "profile");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  net.isOnline = () => true;
  const first = new EventEmitter(), sibling = new EventEmitter();
  let count = 0;
  const check = async () => { count++; };
  scheduleUpdates(sibling, check, false);
  scheduleUpdates(first, check, true);
  assert.equal(powerMonitor.listenerCount("resume"), 1);
  first.emit("closed");
  sibling.emit("closed");
  assert.equal(count, 1);
});
