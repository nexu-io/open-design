import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { serveRelease } from "./fixtures/release.mjs";
import { checkAvailability } from "./fixtures/availability.mjs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { gameStorageConfig } from "./src/host/storage/keys.ts";
import { gameTrackingConfig } from "./src/host/tracking/index.ts";
import { hostErr, hostOk, storageKey, productApiPrefix, productBasePath, validateManifest } from "@opendesignai/contracts";
import { assertContract, checkProduct, createFakeHost, formatReport, requestFakeLeave } from "@opendesignai/contracts/testing";
import { PropertySymbol, Window } from "happy-dom";
import postcss from "postcss";
import { createHash } from "node:crypto";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "vite";
import manifest from "@opendesignai/game/open-design.json" with { type: "json" };
import pkg from "./package.json" with { type: "json" };
import { checkDist } from "./check-dist.mjs";

const entry = pkg.name + manifest.od.app.mount.expose.slice(1);
const release = await serveRelease();
after(() => release.close());
checkAvailability({ browser, entry, manifest });

function builtStyle(name) {
  const expose = pkg.exports["./App"];
  const app = new URL(typeof expose === "string" ? expose : expose.import, import.meta.url);
  return readFileSync(new URL(name, app), "utf8");
}

function stubCssImports(directory) {
  return registerHooks({
    load(url, context, nextLoad) {
      if (!url.startsWith(directory.href) || !url.endsWith(".css")) return nextLoad(url, context);
      return { format: "module", source: "", shortCircuit: true };
    },
  });
}

function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "opengame-package-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function browser(t, path = productBasePath(manifest.name), origin = release.origin) {
  const window = new Window({ url: origin + path });
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const keys = ["MutationObserver", "ResizeObserver", "IntersectionObserver", "HTMLElement", "HTMLInputElement",
    "Element", "Node", "location", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia"];
  const added = keys.filter((key) => !(key in globalThis));
  for (const key of added) globalThis[key] = window[key];
  t.after(async () => {
    await window.close();
    for (const key of added) delete globalThis[key];
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  return window;
}

function buildFixture(probe, options = {}) {
  return build({
    configFile: join(import.meta.dirname, "vite.config.ts"),
    logLevel: "silent",
    build: { lib: { entry: probe }, write: false, ...options },
  });
}

test("the manifest maps to a built ESM mount with declarations for the pinned development shell", async () => {
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(productBasePath(manifest.name), "/studios/game");
  assert.equal(createFakeHost({ product: manifest.name }).context().basePath, productBasePath(manifest.name));
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.od.storage, gameStorageConfig);
  assert.deepEqual(manifest.od.tracking, gameTrackingConfig);
  const labels = JSON.parse(readFileSync(new URL("../../studio/src/i18n/game-studio-ui.json", import.meta.url)));
  assert.deepEqual(manifest.od.app.nav[0].label_i18n,
    Object.fromEntries(Object.entries(labels).map(([locale, terms]) => [locale, terms["Game Studio"]])));
  assert.match(readFileSync(new URL(pkg.exports["./App"].replace(/\.js$/, ".d.ts"), import.meta.url), "utf8"), /function mount\(/);
  const module = await import(entry);
  assert.deepEqual(Object.keys(module), ["mount"]);
  assert.equal(typeof module.mount, "function");
});

test("the public declaration resolves with strict side-effect imports", () => {
  const tsc = join(import.meta.dirname, "node_modules/typescript/bin/tsc");
  for (const [module, resolution] of [["ESNext", "Bundler"], ["NodeNext", "NodeNext"]]) {
    execFileSync(process.execPath, [tsc, "--noEmit", "--noUncheckedSideEffectImports", "--strict",
      "--types", "node", "--skipLibCheck", "false", "--target", "ES2022", "--module", module, "--moduleResolution", resolution,
      "dist/App.d.ts"], { cwd: import.meta.dirname });
  }
});

test("a pending account read shows the loading mark until the guest composer commits", async t => {
  const { document } = browser(t);
  const element = document.body.appendChild(document.createElement("div"));
  const account = Promise.withResolvers();
  const host = createFakeHost({
    product: manifest.name,
    handlers: { "session@1": { getAccount: () => account.promise } },
  });
  const { mount } = await import(entry);
  let pending;
  await act(async () => { pending = mount(element, host.context()); });
  const mark = element.querySelector('[role="status"][aria-label="Loading…"][data-opendesign-loading]');
  const image = mark?.querySelector("img");
  let handle;
  try {
    await act(async () => {
      account.resolve(hostOk({ state: "signed-out" }));
      handle = await pending;
    });
    assert.ok(image);
    assert.equal(mark.isConnected, false);
    assert.equal(mark.childElementCount, 0);
    assert.match(element.querySelector("[data-game-home]").textContent, /Sign in to send/);
  } finally {
    await act(async () => handle?.unmount());
  }
  assert.equal(host.activeSubscriptions(), 0);
});

test("cold mount commits an editable composer before optional model reads finish", async t => {
  const { document } = browser(t);
  const element = document.body.appendChild(document.createElement("div"));
  const pending = [];
  const host = createFakeHost({
    product: manifest.name,
    state: { account: { state: "signed-in", user: { id: "first" } } },
    handlers: { "models@1": { listModels() {
      const task = Promise.withResolvers();
      pending.push(task);
      return task.promise;
    } } },
  });
  const { mount } = await import(entry);
  let handle;
  try {
    await act(async () => {
      handle = await mount(element, host.context());
      assert.ok(element.querySelector('[contenteditable="true"]'), element.textContent.slice(0, 180));
    });
    assert.ok(pending.length > 0);
    const previous = pending.length;
    await act(async () => { host.emit("models@1", "catalogChanged", null); });
    assert.ok(pending.length > previous);
    const refreshed = pending.length;
    await act(async () => { host.emit("session@1", "accountChanged", { state: "signed-in", user: { id: "second" } }); });
    assert.ok(pending.length > refreshed);
  } finally {
    await act(async () => handle?.unmount());
    await act(async () => {
      for (const task of pending) task.resolve(hostOk({ status: "empty", models: [], defaults: {} }));
    });
  }
  assert.equal(host.activeSubscriptions(), 0);
  assert.equal(element.childElementCount, 0);
});

test("the required bridge alone can open and close Game", async t => {
  const { document } = browser(t);
  const element = document.body.appendChild(document.createElement("section"));
  const host = createFakeHost({ product: manifest.name, capabilities: manifest.od.capabilities });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.ok(element.querySelector('[contenteditable="true"]'));
    assert.equal(host.calls.some(call => ["projects@1", "models@1"].includes(call.capability)), false);
  } finally {
    await act(async () => handle.unmount());
  }
  assert.equal(host.activeSubscriptions(), 0);
});

test("the workspace observes the shell account, reacts to changes, and cleans up on unmount", async (t) => {
  const window = browser(t);
  const callbacks = () => window[PropertySymbol.listeners].capturing.get("textInput") ?? [];
  let cycles = 0;
  let timestamp;
  const report = await checkProduct({
    manifest,
    // Allow the loopback transport's 499 ms connection timer to expire before teardown.
    async settle() {
      await act(async () => { await delay(document.querySelector("[data-game-root]") ? 550 : 0); });
    },
    async load() {
      const { mount } = await import(entry);
      return {
        async mount(element, context) {
          // The checker runs both mount cycles and preserves the shared window listener.
          let handle;
          await act(async () => { handle = await mount(element, context); });
          assert.ok(element.querySelector(".om-super-agent"));
          assert.equal(callbacks().length, 1);
          timestamp ??= callbacks()[0];
          assert.equal(callbacks()[0], timestamp);
          return {
            async unmount() {
              await act(async () => handle.unmount());
              assert.equal(element.childElementCount, 0);
              assert.deepEqual(callbacks(), [timestamp]);
              cycles++;
            },
          };
        },
      };
    },
    host: { state: { account: { state: "signed-in", user: { id: "test-user" } } } },
    async exercise({ element, host }) {
      assert.ok(element.querySelector(".om-super-agent"), element.textContent.slice(0, 180));
      const reads = () => host.calls.filter((call) => call.capability === "storage@1" && call.method === "get").length;
      const prior = reads();
      assert.ok(host.calls.some((call) => call.capability === "billing@1" && call.method === "getSummary"));
      await act(async () => {
        host.emit("session@1", "accountChanged", { state: "signed-out" });
      });
      assert.ok(reads() > prior, "The account switch reads a new storage partition");
    },
  });
  assertContract(report);
  assert.ok(report.runtimeChecks.some(({ id, status }) => id === "mount.remount" && status === "pass"));
  assert.equal(cycles, 2, formatReport(report));
  const failures = [...report.checks, ...report.runtimeChecks].filter((check) => check.status === "fail");
  // Lexical registers one timestamp callback per window. This pin must be
  // rechecked on upgrade, including whether the registration is still needed.
  const lexical = new URL("../../node_modules/lexical/", import.meta.url);
  assert.equal(JSON.parse(readFileSync(new URL("package.json", lexical), "utf8")).version, "0.53.0");
  const module = readFileSync(new URL("dist/Lexical.prod.js", lexical));
  assert.equal(createHash("sha256").update(module).digest("hex"),
    "1c907970cf54c14fa4e4fce4bcaf067389854c0434ad3df654945c857c4074b3");
  assert.deepEqual(failures.map(({ id, severity, details }) => [id, severity, details]),
    [["unmount.releases-listeners", "warning", ["window: textInput (capture)"]]], formatReport(report));
});

test("the native contract runs its full remount checks on a page without a Lexical editor", async (t) => {
  browser(t, productBasePath(manifest.name) + "/missing");
  const { mount } = await import(entry);
  const report = await checkProduct({
    manifest,
    async mount(element, context) {
      let handle;
      await act(async () => { handle = await mount(element, context); });
      assert.equal(element.querySelector("h1")?.textContent, "Page not found");
      return { unmount: () => act(async () => handle.unmount()) };
    },
    async settle() { await act(async () => { await delay(document.querySelector("[data-game-root]") ? 550 : 0); }); },
  });
  assertContract(report);
  assert.ok(report.runtimeChecks.some(({ id, status }) => id === "mount.remount" && status === "pass"));
});

test("five workspace mounts reuse one Lexical textInput capture listener", async (t) => {
  const window = browser(t, "/studios/game");
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({ product: manifest.name, basePath: "/studios/game", state: { account: { state: "signed-out" } } });
  const { mount } = await import(entry);
  const listeners = () => window[PropertySymbol.listeners].capturing.get("textInput") ?? [];
  assert.equal(listeners().length, 0);
  let timestampListener;
  for (let attempt = 0; attempt < 5; attempt++) {
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    try {
      assert.ok(element.querySelector(".om-super-agent"));
      assert.equal(listeners().length, 1);
      timestampListener ??= listeners()[0];
      assert.equal(listeners()[0], timestampListener);
    } finally {
      await act(async () => handle.unmount());
    }
    assert.equal(host.activeSubscriptions(), 0);
    assert.equal(element.childElementCount, 0);
    assert.deepEqual(listeners(), [timestampListener]);
  }
});

test("opening the full workspace after a cold mount reuses the same window textInput listener across cycles", async t => {
  const window = browser(t);
  const element = document.body.appendChild(document.createElement("div"));
  const host = createFakeHost({ product: manifest.name });
  const { mount } = await import(entry);
  const listeners = () => window[PropertySymbol.listeners].capturing.get("textInput") ?? [];
  let first;
  for (let cycle = 0; cycle < 3; cycle++) {
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    try {
      first ??= listeners()[0];
      assert.ok(first);
      assert.deepEqual(listeners(), [first]);
      const explore = element.querySelector("[data-game-home] > section > button");
      assert.ok(explore);
      await act(async () => { explore.click(); });
      for (let i = 0; i < 50 && element.querySelector("[data-game-home]"); i++) {
        await act(async () => { await delay(20); });
      }
      assert.equal(element.querySelector("[data-game-home]"), null);
      assert.ok(element.querySelector(".om-sa-composer [contenteditable=true]"));
      assert.deepEqual(listeners(), [first]);
    } finally {
      await act(async () => handle.unmount());
    }
    assert.deepEqual(listeners(), [first]);
    assert.equal(host.activeSubscriptions(), 0);
  }
});

test("unmount aborts pending home requests and releases timers and subscriptions before late responses", async t => {
  const window = browser(t);
  const element = document.body.appendChild(document.createElement("div"));
  const host = createFakeHost({ product: manifest.name });
  const requests = [];
  const timers = new Set();
  for (const target of [globalThis, window]) {
    for (const [start, stop] of [["setTimeout", "clearTimeout"], ["setInterval", "clearInterval"]]) {
      const schedule = target[start].bind(target);
      const cancel = target[stop].bind(target);
      t.mock.method(target, start, (callback, ms, ...args) => {
        const handle = schedule((...params) => {
          if (start === "setTimeout") timers.delete(handle);
          callback(...params);
        }, ms, ...args);
        timers.add(handle);
        return handle;
      });
      t.mock.method(target, stop, handle => {
        timers.delete(handle);
        cancel(handle);
      });
    }
  }
  t.mock.method(globalThis, "fetch", (input, init) => {
    const response = Promise.withResolvers();
    const url = input instanceof Request ? input.url : String(input);
    const signal = init?.signal ?? input.signal;
    requests.push({ url, signal, response });
    return response.promise;
  });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.ok(requests.some(({ url }) => url.endsWith("/games/runtime-config")));
    assert.ok(requests.every(({ signal }) => signal && !signal.aborted));
  } finally {
    await act(async () => handle.unmount());
  }
  assert.ok(requests.every(({ signal }) => signal.aborted));
  assert.equal(timers.size, 0);
  assert.equal(host.activeSubscriptions(), 0);
  const calls = host.calls.length;
  const count = requests.length;
  const decode = t.mock.fn(async () => ({}));
  await act(async () => {
    for (const { response } of requests) response.resolve({ ok: true, json: decode });
    await delay(0);
  });
  assert.equal(decode.mock.callCount(), 0);
  assert.equal(requests.length, count);
  assert.equal(host.calls.length, calls);
  assert.equal(timers.size, 0);
  assert.equal(element.childElementCount, 0);
});

test("Game follows the nearest theme and only moves portals into its own fullscreen stage", async t => {
  const { document, Event } = browser(t);
  const element = document.body.appendChild(document.createElement("main"));
  element.dataset.odProduct = "game";
  const other = document.body.appendChild(document.createElement("aside"));
  document.documentElement.dataset.theme = "light";
  element.dataset.theme = "dark";
  const host = createFakeHost({ product: manifest.name });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  const root = element.querySelector("[data-game-root]");
  const portal = root.querySelector("[data-game-portals]");
  const container = root.querySelector("[data-game-viewport]").appendChild(document.createElement("div"));
  container.className = "om-gf-container";
  const stage = container.appendChild(document.createElement("div"));
  other.className = stage.className = "om-gf-viewport";
  function fullscreen(target) {
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: target });
    document.dispatchEvent(new Event("fullscreenchange"));
  }
  try {
    assert.equal(root.dataset.theme, "dark");
    await act(async () => {
      delete element.dataset.theme;
      await delay(10);
    });
    assert.equal(root.dataset.theme, "paper");
    // Apply the emitted fallback rules to the real mount, without a native fullscreen event.
    container.dataset.fallbackFullscreen = "true";
    const style = document.head.appendChild(document.createElement("style"));
    for (const file of ["GameWorkspace.css", "ArtifactBrowserPane.css"]) {
      postcss.parse(builtStyle(file)).walkRules(/data-fallback-fullscreen/, rule => {
        style.textContent += rule.toString();
      });
    }
    const level = node => Number(document.defaultView.getComputedStyle(node).zIndex);
    assert.ok(level(container) > 0 && level(portal) > level(container));
    delete container.dataset.fallbackFullscreen;
    await act(async () => fullscreen(stage));
    assert.equal(portal.parentNode, stage);
    await act(async () => fullscreen(other));
    assert.equal(portal.parentNode, root);
    assert.equal(other.childElementCount, 0);
  } finally {
    await act(async () => handle.unmount());
  }
  document.documentElement.dataset.theme = "dark";
  fullscreen(stage);
  await delay(10);
  assert.equal(root.dataset.theme, "paper");
  assert.equal(portal.parentNode, root);
  assert.equal(element.childElementCount, 0);
});

test("a concurrent mount cannot replace the active workspace or mutate another product root", async (t) => {
  const { document } = browser(t);
  const root = document.body.appendChild(document.createElement("div"));
  const other = document.body.appendChild(document.createElement("div"));
  other.textContent = "Other product";
  const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-out" } } });
  const { mount } = await import(entry);
  let handle;
  await act(async () => {
    const first = mount(root, host.context());
    await assert.rejects(mount(other, host.context()), /already mounted/);
    handle = await first;
  });
  try {
    const workspace = root.querySelector(".om-super-agent");
    assert.ok(workspace);
    await assert.rejects(mount(other, host.context()), /already mounted/);
    assert.equal(root.querySelector(".om-super-agent"), workspace);
    assert.equal(host.state.leaveGuards.size, 0);
  } finally {
    await act(async () => handle.unmount());
  }
  assert.equal(host.activeSubscriptions(), 0);
  assert.equal(other.innerHTML, "Other product");
});

test("mount hydrates a declared legacy preference and leaves the rollback key intact", async (t) => {
  const window = browser(t);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const { legacyKeys, schemaVersion } = manifest.od.storage;
  const host = createFakeHost({
    product: manifest.name, legacyKeys, storageSchemaVersion: schemaVersion,
    state: { account: { state: "signed-out" } },
  });
  const local = host.state.storage.local;
  local.set("om.game-feed.audio.v1", "off");
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.equal(local.get(storageKey(manifest.name, "feed.audio.v1", schemaVersion)), "off");
    assert.equal(local.get("om.game-feed.audio.v1"), "off");
  } finally {
    await act(async () => handle.unmount());
  }
});

test("remix copies migrate both the exact key and scoped keys without losing rollback data", async (t) => {
  const window = browser(t);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const { legacyKeys, schemaVersion } = manifest.od.storage;
  const host = createFakeHost({
    product: manifest.name, legacyKeys, storageSchemaVersion: schemaVersion,
    state: { account: { state: "signed-out" } },
  });
  const local = host.state.storage.local;
  const legacy = "og.remix-flow.copies.v2";
  const target = "remix.copy.v2";
  const guest = ":cloud:guest";
  local.set(legacy, "previous local copy");
  local.set(legacy + guest, "previous guest copy");
  const context = host.context();
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, context); });
  try {
    assert.equal(local.get(storageKey(manifest.name, target + guest, schemaVersion)), "previous guest copy");
    const read = await context.bridge.invoke("storage@1", "get", { area: "local", key: target });
    assert.equal(read.data.value, "previous local copy");
    assert.equal(local.get(storageKey(manifest.name, target, schemaVersion)), "previous local copy");
    assert.equal(local.get(legacy), "previous local copy");
    assert.equal(local.get(legacy + guest), "previous guest copy");
  } finally {
    await act(async () => handle.unmount());
  }
});

test("an idle workspace does not install a leave guard", async (t) => {
  const window = browser(t);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-out" } } });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.equal(host.state.leaveGuards?.size, 0);
    await act(async () => { assert.equal(await requestFakeLeave(host), true); });
    assert.equal(host.calls.filter(call => call.method === "confirmLeave").length, 0);
  } finally {
    await act(async () => handle.unmount());
  }
  assert.equal(host.state.leaveGuards?.size, 0);
  assert.equal(host.activeSubscriptions(), 0);
});

test("leaving a chat waits for every remix save and blocks until a failed save is retried", async (t) => {
  // Resolve the host peers before Vite selects the production build mode.
  await import(entry);
  // Expose the same lazy queue to this test without adding a public product export.
  const dir = mkdtempSync(join(import.meta.dirname, ".game-leave-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const probe = join(dir, "probe.mjs");
  const outDir = join(dir, "dist");
  writeFileSync(probe, `
    export { mount } from "../src/App.tsx";
    export const edits = () => import("./edits.mjs");
  `);
  writeFileSync(join(dir, "edits.mjs"), `
    export { gameApi } from "../../../studio/src/motion/game/gameCatalogRuntime.ts";
    export { persistGameCopy } from "../../../studio/src/motion/game/remixSaveQueue.ts";
  `);
  await buildFixture(probe, { outDir, write: true });
  const root = pathToFileURL(realpathSync(outDir) + "/");
  const fixture = await serveRelease(root);
  t.after(() => fixture.close());
  const window = browser(t, productBasePath(manifest.name) + "?chat=conversation", fixture.origin);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const account = { state: "signed-in", user: { id: "owner" } };
  const host = createFakeHost({ product: manifest.name, state: { account } });
  const { mount, edits } = await import(new URL("App.js", root).href);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.equal(host.state.leaveGuards.size, 0);
    const { gameApi, persistGameCopy } = await edits();
    t.mock.method(gameApi, "saveRemixState", (id) => (id === "a" ? first : second).promise);
    const save = id => persistGameCopy({ id }, { skinId: "blue" });
    let a, b;
    await act(async () => { a = save("a"); b = save("b"); });
    assert.equal(host.state.leaveGuards.size, 1);
    const confirms = () => host.calls.filter(call => call.method === "confirmLeave").length;
    await act(async () => {
      const leaving = requestFakeLeave(host, "navigate", 2000);
      first.resolve({ id: "a" });
      await a;
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(confirms(), 0);
      second.resolve({ id: "b" });
      await b;
      assert.equal(await leaving, true);
    });
    assert.equal(confirms(), 1);
    gameApi.saveRemixState.mock.mockImplementationOnce(async () => { throw new Error("Save rejected"); });
    await act(async () => { await assert.rejects(save("a"), /Save rejected/); });
    assert.equal(host.state.leaveGuards.size, 1);
    await act(async () => { assert.equal(await requestFakeLeave(host, "navigate", 100), false); });
    assert.equal(confirms(), 1);
    assert.match(element.querySelector("[data-game-toasts]")?.textContent, /Could not save/);
    await act(async () => host.emit("session@1", "accountChanged", { state: "signed-in", user: { id: "other" } }));
    await act(async () => { assert.equal(await requestFakeLeave(host), true); });
    assert.equal(confirms(), 1);
    await act(async () => host.emit("session@1", "accountChanged", account));
    assert.equal(host.state.leaveGuards.size, 1);
    await act(async () => { await save("a"); });
    assert.equal(host.state.leaveGuards.size, 0);
    await act(async () => { assert.equal(await requestFakeLeave(host), true); });
    assert.equal(confirms(), 1);

    // The shell can switch products before disposing Game. The queue still
    // belongs to this workspace, regardless of the new URL or its ID.
    const pending = Promise.withResolvers();
    gameApi.saveRemixState.mock.mockImplementationOnce(() => pending.promise);
    let last;
    await act(async () => { last = save("last"); });
    window.history.replaceState(null, "", "/design?id=unrelated");
    await act(async () => {
      const disposing = handle.unmount();
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(element.querySelector(".om-super-agent"));
      pending.resolve({ id: "last" });
      await Promise.all([last, disposing]);
    });
    assert.equal(element.childElementCount, 0);
  } finally {
    first.resolve({ id: "a" });
    second.resolve({ id: "b" });
    await act(async () => handle.unmount());
  }
});

test("failed storage writes keep the workspace mounted without confirming leave", async (t) => {
  const window = browser(t);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const unavailable = t.mock.fn(() => hostErr("QUOTA_EXCEEDED", "no space"));
  const host = createFakeHost({
    product: manifest.name, state: { account: { state: "signed-out" } },
    handlers: { "storage@1": { set: unavailable, remove: unavailable } },
  });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    assert.ok(unavailable.mock.callCount(), "the workspace attempted a write");
    for (let attempt = 0; attempt < 2; attempt++) {
      const writes = unavailable.mock.callCount();
      await act(async () => { assert.equal(await requestFakeLeave(host, "navigate", 100), false); });
      assert.ok(unavailable.mock.callCount() > writes);
      assert.equal(host.state.leaveGuards.size, 1);
      assert.equal(host.calls.filter(call => call.method === "confirmLeave").length, 0);
      assert.match(element.querySelector("[data-game-toasts]")?.textContent, /Could not save/);
    }
    unavailable.mock.mockImplementation(() => hostOk(null));
    await act(async () => { assert.equal(await requestFakeLeave(host), true); });
    assert.equal(host.calls.filter(call => call.method === "confirmLeave").length, 1);
    assert.equal(host.state.leaveGuards.size, 0);
  } finally {
    await act(async () => handle.unmount());
  }
  assert.equal(host.activeSubscriptions(), 0);
});

test("failed storage initialization releases the account before any workspace render", async (t) => {
  const window = browser(t);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({
    product: manifest.name, state: { account: { state: "signed-out" } },
    handlers: { "storage@1": { get: () => hostErr("UNSUPPORTED", "storage unavailable") } },
  });
  const { mount } = await import(entry);
  await assert.rejects(mount(element, host.context()), /Game storage read failed/);
  assert.equal(host.activeSubscriptions(), 0);
  assert.equal(element.childElementCount, 0);
});

test("a failed mount disposes the browser router", async (t) => {
  const window = browser(t);
  const added = t.mock.method(window, "addEventListener");
  const removed = t.mock.method(window, "removeEventListener");
  const context = createFakeHost({ product: manifest.name }).context();
  const { mount } = await import(entry);

  const element = window.document.body.appendChild(window.document.createElement("div"));
  const listen = window.HTMLElement.prototype.addEventListener;
  t.mock.method(window.HTMLElement.prototype, "addEventListener", function (...args) {
    if (this.hasAttribute("data-game-viewport")) throw new Error("Render initialization failed");
    return listen.apply(this, args);
  });
  await assert.rejects(mount(element, context), /Render initialization failed/);
  assert.equal(element.childElementCount, 0);
  const registered = added.mock.calls.find(({ arguments: args }) => args[0] === "popstate");
  assert.ok(registered, "The router registered a popstate listener");
  assert.ok(removed.mock.calls.some(({ arguments: args }) =>
    args[0] === "popstate" && args[1] === registered.arguments[1]), "The router released its popstate listener");
});

test("invalid shell basenames are rejected before connecting or mutating the mount", async (t) => {
  const window = browser(t);
  const element = window.document.createElement("div");
  const host = createFakeHost({ product: manifest.name });
  const { mount } = await import(entry);
  for (const basePath of ["", "relative", "/studios/game/", "//outside.example", "/a/../b", "/a?b", "/a#b"]) {
    await assert.rejects(mount(element, { ...host.context(), basePath }), /Invalid Game base path/);
  }
  assert.equal(host.calls.length, 0);
  assert.equal(element.childElementCount, 0);
});

for (const basePath of [productBasePath(manifest.name), "/custom/game", "/"]) {
  test(`an unknown route returns to Game at ${basePath} and unmounts only once`, async (t) => {
    const window = browser(t, (basePath === "/" ? "" : basePath) + "/unknown/child");
    const removed = t.mock.method(window, "removeEventListener");
    const element = window.document.body.appendChild(window.document.createElement("div"));
    const context = createFakeHost({ product: manifest.name, basePath }).context();
    const { mount } = await import(entry);

    let handle;
    await act(async () => { handle = await mount(element, context); });
    try {
      assert.equal(element.querySelector("h1")?.textContent, "Page not found");
      const link = element.querySelector(`a[href="${basePath}"]`);
      assert.ok(link);
      await act(async () => link.click());
      assert.equal(window.location.pathname, basePath);
      assert.ok(element.querySelector(".om-super-agent"));
    } finally {
      await act(async () => handle.unmount());
      const removals = removed.mock.callCount();
      await act(async () => handle.unmount());
      assert.equal(removed.mock.callCount(), removals);
    }
  });
}

for (const [route, status] of [["?game=", 200], ["play/", 503]]) {
  test(`unmount ignores a late ${status === 200 ? "empty" : "failed"} lookup on the ${route} route`, async t => {
    const id = "catch-goose-3d";
    const { document } = browser(t, productBasePath(manifest.name) + "/" + route + id);
    const element = document.body.appendChild(document.createElement("div"));
    const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-out" } } });
    // Hold the body after the transport's abort check so lookup can settle after host release.
    const body = Promise.withResolvers();
    const card = Response.json(null, { status });
    const read = t.mock.method(card, "json", () => body.promise);
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (input, init) =>
      String(input).endsWith(productApiPrefix(manifest.name) + "/games/" + id + "/card?details=play") ? card : fetch(input, init));
    const { mount } = await import(entry);
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    await act(async () => handle.unmount());
    assert.equal(read.mock.callCount(), 1);
    body.resolve(status === 200 ? null : { error: "Unavailable" });
    await delay(0);
    assert.equal(element.childElementCount, 0);
    assert.equal(host.activeSubscriptions(), 0);
  });
}

// Production Studio replaces these bookmarks: play and editor stay in Game, explore leaves it.
for (const [path, target] of [
  ["play/trial", { route: "?templatePublicationId=release&via=share&game=trial#stage" }],
  ["play/%E6%B8%B8%E6%88%8F", { route: "?templatePublicationId=release&via=share&game=%E6%B8%B8%E6%88%8F#stage" }],
  ["editor/trial", { route: "?templatePublicationId=release&via=share&game=trial#stage" }],
  ["editor/a%20b", { route: "?templatePublicationId=release&via=share&game=a+b#stage" }],
  ["explore", { shell: "/explore?templatePublicationId=release&via=share#stage" }],
  ["explore/", { shell: "/explore?templatePublicationId=release&via=share#stage" }],
]) {
  test(`the legacy ${path} bookmark lands where production Studio sends it`, async (t) => {
    const basePath = "/custom/game";
    const query = "?templatePublicationId=release&via=share#stage";
    const window = browser(t, basePath + "/" + path + query);
    const element = window.document.body.appendChild(window.document.createElement("div"));
    const host = createFakeHost({ product: manifest.name, basePath, state: { account: { state: "signed-out" } } });
    const { mount } = await import(entry);
    const start = release.requests.length;
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    try {
      await act(async () => { await delay(100); });
      const cards = release.requests.slice(start).filter((url) => url.pathname.endsWith("/card"));
      const navigations = host.state.chrome.filter(call => call.method === "navigate");
      if (target.route) {
        assert.equal(window.location.pathname + window.location.search + window.location.hash, basePath + target.route);
        assert.deepEqual(navigations, []);
        assert.ok(element.querySelector(".om-super-agent"));
        assert.ok(cards.length);
        for (const url of cards) {
          assert.equal(url.pathname, productApiPrefix(manifest.name) + "/games/" + path.split("/")[1] + "/card");
          assert.equal(url.searchParams.get("templatePublicationId"), "release");
        }
      } else {
        assert.deepEqual(navigations.map(call => call.params), [{ to: target.shell, replace: true }]);
        assert.deepEqual(cards, []);
        assert.equal(element.querySelector(".om-super-agent"), null);
      }
    } finally {
      await act(async () => handle.unmount());
    }
    assert.equal(host.activeSubscriptions(), 0);
    assert.equal(element.childElementCount, 0);
  });
}

test("without a host API prefix the packaged mount keeps every gateway request on the product default", async (t) => {
  // src/host/api/prefix-mount.test.mjs covers a host prefix in its own process.
  const prefix = productApiPrefix(manifest.name);
  const window = browser(t, productBasePath(manifest.name) + "/?templatePublicationId=release&game=trial");
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-out" } } });
  const context = host.context();
  assert.equal("apiPrefix" in context, false);
  const { mount } = await import(entry);
  const start = release.requests.length;
  let handle;
  await act(async () => { handle = await mount(element, context); });
  try {
    await act(async () => { await delay(100); });
    const paths = release.requests.slice(start).map(url => url.pathname);
    assert.ok(paths.includes(prefix + "/games/trial/card"), paths.join(", "));
    for (const path of paths) assert.ok(path.startsWith(prefix + "/"), path);
  } finally {
    await act(async () => handle.unmount());
  }
});

test("the artifact scan rejects shared runtimes and browser side effects in lazy chunks", async (t) => {
  const directory = temporaryDirectory(t);
  writeFileSync(join(directory, "App.js"), "export {};");
  const lazy = join(directory, "lazy.js");
  const cases = [
    ["import(this.lottieLoaderUrl);", /Computed import/],
    ["indexedDB.open('cache');", /raw browser/],
    ["navigator.serviceWorker.register('worker.js');", /raw browser/],
    ["new BroadcastChannel('account');", /raw browser/],
    ['document["cookie"] = "seen=1";', /raw browser/],
    ["localStorage.removeItem('draft');", /raw browser/],
    ['Symbol.for("react.transitional.element");', /embeds a React/],
    ['require("react-dom/client");', /through CommonJS/],
  ];
  for (const [source, reason] of cases) {
    writeFileSync(lazy, source);
    await assert.rejects(checkDist(directory), reason);
  }
});

test("the artifact scan distinguishes publishing text from executable Web Storage access", async (t) => {
  const directory = temporaryDirectory(t);
  const peers = ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"];
  writeFileSync(join(directory, "App.js"), peers.map(id => `import "${id}";`).join("\n") + '\nimport("./publish.mjs");');
  const chunk = join(directory, "publish.mjs");
  const text = [
    '// localStorage and sessionStorage only appear in publishing instructions.',
    'const guide = "Do not use localStorage or sessionStorage.";',
    'const files = new Map(); files.set("guide.md", "Never rely on localStorage");',
    'files.set("sdk.js", guide); files.get("id", "Avoid sessionStorage");',
    'setTimeout(() => {}, 0, "Do not use localStorage");',
    'const pattern = /localStorage/; files[pattern];',
    'function path(obj, cond) { let s = "a"; if (cond) s = s + "/" + s; return obj[s]; }',
    'function lookup(obj, key) { const text = "localStorage"; return obj[key]; }',
    'const body = "return 1"; new Function(body); setTimeout(() => {}, 0);',
    'const schedule = setTimeout; schedule(() => {}, 0, "Avoid localStorage");',
    'const prefix = flag ? "file" : "guide"; files[`${prefix}${flag ? "X" : "Y"}`];',
    'const sdk = `window.localStorage.getItem("${key}"); sessionStorage.setItem("old", "1");`;',
    'export { guide, sdk };',
  ].join("\n");
  writeFileSync(chunk, text);
  assert.equal(await checkDist(directory), 2);
  for (const expression of [
    "window.localStorage", "sessionStorage.clear()", "globalThis?.sessionStorage",
    'window?.["localStorage"]', "window[`sessionStorage`]", 'window["local" + "Storage"]',
    'const { localStorage: cache } = window', 'const { "sessionStorage": cache } = self',
    'window[useLocal ? "localStorage" : "sessionStorage"]', 'window[`local${"Storage"}`]',
    'Reflect.get(window, "sessionStorage")', 'const name = "localStorage"; window[name]',
    'const sdkPart = `value: ${localStorage.getItem("key")}`',
    'const task = () => window["session\\u0053torage"]',
    'eval("localStorage.clear()")', 'new Function("return sessionStorage")',
    '(0, eval)("localStorage.clear()")', '(0, window.eval)("localStorage.clear()")',
    '(window?.["eval"])("sessionStorage.clear()")',
    'const code = "localStorage.clear()"; eval(code)',
    'const code = "localStorage.clear()"; new Function(code)',
    'const code = "sessionStorage.clear()"; setTimeout(code, 0)',
    'eval("local" + "Storage.clear()")', 'eval("local\\u0053torage.clear()")',
    'new Function("return local" + "Storage")', 'eval(getCode())',
    'setInterval(getCode(), 1000)', 'Function(unknownBody)',
    'function lookup(k = "localStorage") { return window[k] }',
    'const a = "localStorage"; const b = a; window[b]',
    'const key = "localStorage"; window[`${key}`]',
    'const key = flag ? "localStorage" : "safe"; window[`${key}`]',
    'const left = flag ? "session" : "safe"; window[`${left}${one ? "Key" : "Storage"}`]',
    'const run = eval; run("localStorage.clear()")',
    'const wait = setTimeout; wait("localStorage.clear()", 0)',
    'const name = "eval"; window[name]("localStorage.clear()")',
    'const name = "ev"; const run = window[`${name}al`]; run(source)',
    'const wait = flag ? setInterval : run; wait("sessionStorage.clear()", 1)',
    'const make = Function; new make("return localStorage")',
    'const run = window.eval; run.call(null, "sessionStorage.clear()")',
    'const code = "localStorage.clear()"; eval.call(null, code)',
    'eval(window.payload)', 'eval(globalThis.code)', 'new Function(window.payload)()',
    'setTimeout(window.payload, 0)', 'setInterval(self.code, 5)',
    'import { mod } from "./mod.js"; eval(mod.code)',
    'eval(globalThis.x + "localStorage.clear()")',
    'window[globalThis.x + "localStorage"]', 'Reflect.get(window, globalThis.x + "sessionStorage")',
    'let code = "local"; code += "Storage.clear()"; eval(code)',
    'var k = "safe"; var k = "localStorage"; window[k]',
    'var code = "safe"; var code = "localStorage.clear()"; eval(code)',
    'for (let k = "safe"; false; ) {} const k = "sessionStorage"; window[k]',
    'for (let code = "safe"; false; ) {} const code = "localStorage.clear()"; eval(code)',
    'try {} catch (k) {} const k = "localStorage"; window[k]',
    'if (yes) { var k = "sessionStorage"; } window[k]',
    'const [k] = ["sessionStorage"]; window[k]',
    'const cfg = { k: "localStorage" }; window[cfg.k]',
    'new Function("v=localStorage", "return v")',
    'const prefix = "session"; window[prefix + "Storage"]',
    'Object.hasOwn(window, "localStorage")', 'Reflect.get.call(null, window, "sessionStorage")',
    '(() => {}).constructor("return localStorage")',
  ]) {
    writeFileSync(chunk, text + "\n" + expression);
    await assert.rejects(checkDist(directory), /raw browser/, expression);
  }
  writeFileSync(chunk, "export const broken =");
  await assert.rejects(checkDist(directory), { code: "PARSE_ERROR" });
  writeFileSync(chunk, text);
  writeFileSync(join(directory, "preview.html"), "<script>sessionStorage.clear()</script>");
  await assert.rejects(checkDist(directory), /raw browser/);
});

test("minified publishing data does not taint unrelated computed property names", async (t) => {
  const directory = temporaryDirectory(t);
  const entry = join(temporaryDirectory(t), "catalog.js");
  writeFileSync(entry, [
    'export const platform = "SUD OpenPaaS";',
    'export const guide = "Do not access localStorage or sessionStorage.";',
    'export function lookup(obj, key) { return obj[key]; }',
  ].join("\n"));
  const [result] = await build({
    configFile: false, logLevel: "silent",
    build: { lib: { entry, formats: ["es"] }, write: false },
  });
  const code = result.output.find(item => item.isEntry).code;
  assert.match(code, /localStorage/);
  const peers = ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"];
  writeFileSync(join(directory, "App.js"), peers.map(id => `import "${id}";`).join("\n") + "\n" + code);
  assert.equal(await checkDist(directory), 1);
});

test("the artifact scan rejects the real Rolldown require shim but accepts publishing instructions", async (t) => {
  const directory = temporaryDirectory(t);
  const entry = join(temporaryDirectory(t), "fixture.js");
  const peers = ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"];
  const imports = peers.map(id => `import "${id}";`).join("\n");
  const guide = readFileSync(join(import.meta.dirname, "../../skills/openmotion-game/references/openpaas-runtime3-port.md"), "utf8");
  assert.ok(guide.includes("Calling `require("));
  writeFileSync(join(directory, "App.js"), imports + "\nexport const guide = " + JSON.stringify(guide));
  assert.equal(await checkDist(directory), 1);

  writeFileSync(entry, "export const load = name => require(name)");
  const [result] = await build({
    configFile: false, logLevel: "silent",
    build: { lib: { entry, formats: ["es"] }, write: false },
  });
  const generated = result.output.find(item => item.isEntry);
  assert.ok(Object.hasOwn(generated.modules, "\0rolldown/runtime.js"));
  writeFileSync(join(directory, "runtime.js"), generated.code);
  await assert.rejects(checkDist(directory), /through CommonJS/);
});

test("the Game build rejects editor and legacy shell imports", async (t) => {
  const directory = temporaryDirectory(t);
  const probe = join(directory, "probe.js");
  for (const file of [
    "studio/src/player/cache.ts",
    "studio/src/utils/externalConflictStorage.ts",
    "studio/src/motion/googleOneTap.tsx",
    "studio/src/motion/popupAuth.ts",
    "studio/src/motion/launchModalConfig.ts",
    "studio/src/motion/campaignAttribution.ts",
    "packages/edit-core/index.ts",
  ]) {
    const input = join(directory, file);
    mkdirSync(dirname(input), { recursive: true });
    writeFileSync(input, "export const value = 1;");
    writeFileSync(probe, "export { value } from './" + file + "';");
    await assert.rejects(
      buildFixture(probe),
      new RegExp("Legacy Studio, editor, auth, or campaign input: .*" + RegExp.escape(file)),
    );
  }
});

test("the guest redirect ships scoped loading styles without Studio shell resets", () => {
  const css = builtStyle("GuestSignInModal.css");
  assert.match(css, /:where\(\[data-od-product=game\]\) \.motion-loading\{[^}]*display:grid/);
  assert.match(css, /\.motion-loading\[data-full-page\]\{background:var\(--motion-shell\)/);
  assert.match(css, /\.motion-loading-label\{[^}]*color:var\(--motion-muted\)/);
  assert.doesNotMatch(css, /#root/);
});

test("the cold composer defers workspace controls and no bundle resets the shell", () => {
  const mount = builtStyle("App.css");
  const home = builtStyle("GameHome.css");
  const workspace = builtStyle("GameWorkspace.css");
  assert.match(home, /om-sa-composer-editor/);
  assert.doesNotMatch(home, /@layer utilities|om-select-popup/);
  assert.match(mount, /data-game-root/);
  assert.doesNotMatch(mount, /@layer utilities|om-select-popup|hf-toast-viewport/);
  assert.match(workspace, /@layer utilities/);
  assert.match(workspace, /om-select-popup/);
  assert.match(workspace, /hf-toast-viewport/);
  assert.match(workspace, /var\(--motion-promo-green-track-a,/);
  assert.match(workspace, /var\(--motion-promo-green-border,\s*light-dark\(/);
  assert.match(workspace, /var\(--motion-promo-green-pill-bg,\s*light-dark\(/);
  assert.match(workspace, /var\(--motion-promo-vivid-bg,\s*radial-gradient\(/);
  assert.match(workspace, /light-dark\(/);
  for (const css of [mount, home, workspace]) {
    assert.doesNotMatch(css, /@layer properties|--timeline-/);
    // Embedded SVG marks can contain prefers-color-scheme queries inside their data URLs.
    postcss.parse(css).walkDecls(({ prop }) => {
      assert.doesNotMatch(prop, /^(?:--motion-bg|color-scheme|--om-desktop-titlebar-height)$/);
    });
    assert.doesNotMatch(css, /\[data-od-product=game\]\) \*(?:,|\{)/);
  }
});

test("Game emits shared control durations, reduced motion and the reference theme defaults", () => {
  const css = builtStyle("GameWorkspace.css");
  const sheet = postcss.parse(css);
  const durations = ["open", "hover", "press", "focus", "tooltip"];
  for (const name of durations) {
    const values = [];
    sheet.walkRules(new RegExp(`\\.duration-${name}$`), rule => {
      rule.walkDecls("transition-duration", decl => values.push([rule.parent.params, decl.value]));
    });
    assert.deepEqual(values, [["utilities", `var(--duration-${name})`], ["(prefers-reduced-motion:reduce)", "0s"]]);
    assert.ok(css.includes(`--duration-${name}:`));
  }
  assert.ok(css.includes("--color-emerald-500:"), "Direct Studio token references still resolve");
  assert.ok(css.includes("var(--default-transition-duration,.15s)"));
  assert.ok(css.includes("var(--default-transition-timing-function,cubic-bezier("));
  assert.ok(css.includes("var(--animate-spin,game-spin 1s linear infinite)"));
  assert.ok(css.includes("@keyframes game-spin"));
});

test("the Game build imports the styles emitted for its entry and lazy chunks", async (t) => {
  const directory = temporaryDirectory(t);
  const probe = join(directory, "probe.js");
  const outDir = join(directory, "dist");
  writeFileSync(probe, 'import "./home.css"; export const load = () => import("./lazy.js");');
  writeFileSync(join(directory, "lazy.js"), 'import "./lazy.css"; export const lazy = 1;');
  writeFileSync(join(directory, "home.css"), '[data-od-product="game"] .home { display: block; }');
  writeFileSync(join(directory, "lazy.css"), '[data-od-product="game"] .lazy { display: none; }');

  await buildFixture(probe, { outDir, write: true });
  const output = readdirSync(outDir);
  const source = (file) => readFileSync(join(outDir, file), "utf8");
  const stylesheetImport = /^import "\.\/([^"\n]+\.css)";/;
  const entryStylesheet = source("App.js").match(stylesheetImport)?.[1];
  assert.ok(entryStylesheet, "Expected a stylesheet import in App.js");
  assert.match(source(entryStylesheet), /\.home\b/);
  assert.match(source("App.js"), /import\("\.\/lazy[^"\n]+\.js"\)/);
  const lazy = output.find((file) => /^lazy.*\.js$/.test(file));
  assert.ok(lazy, "Expected a lazy JS chunk");
  const lazyStylesheet = source(lazy).match(stylesheetImport)?.[1];
  assert.ok(lazyStylesheet, "Expected a stylesheet import in the lazy JS chunk");
  assert.match(source(lazyStylesheet), /\.lazy\b/);
  assert.equal(output.filter((file) => file.endsWith(".css")).length, 2);
  const outputEntry = pathToFileURL(join(realpathSync(outDir), "App.js"));
  const cssImports = stubCssImports(new URL("./", outputEntry));
  t.after(() => cssImports.deregister());
  const { load } = await import(outputEntry.href);
  assert.equal((await load()).lazy, 1);
});

const stylesheetFixturePeers = ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"]
  .map((peer) => `import "${peer}";`).join("\n");

test("the artifact scan checks stylesheet references and the product CSS scope", async (t) => {
  const directory = temporaryDirectory(t);
  const app = join(directory, "App.js");
  const stylesheet = join(directory, "App.css");
  const scoped = '[data-od-product="game"] .home { display: block; }';
  writeFileSync(stylesheet, scoped);
  writeFileSync(app, stylesheetFixturePeers);
  await assert.rejects(async () => checkDist(directory), /Unreferenced stylesheet.*App\.css/);

  writeFileSync(app, 'import "./App.css";\n' + stylesheetFixturePeers);
  for (const css of [':is([data-od-product="game"] .a, [data-od-product="game"] .b) { display: none; }',
    "body { display: block; }", "@keyframes spin { to { opacity: 1; } }",
    '@property --progress { syntax: "<number>"; inherits: false; initial-value: 0; }']) {
    writeFileSync(stylesheet, css);
    await assert.rejects(async () => checkDist(directory), /globals\.styles.*App\.css/s);
  }
  writeFileSync(stylesheet, scoped);
  assert.equal(await checkDist(directory), 2);
  rmSync(stylesheet);
  await assert.rejects(async () => checkDist(directory), /Missing stylesheet.*App\.css/);
});

test("the artifact scan requires an outer Game root on every selector in lazy CSS", async (t) => {
  const directory = temporaryDirectory(t);
  const assets = join(directory, "assets");
  mkdirSync(assets);
  const root = ":where([data-od-product=game])";
  writeFileSync(join(directory, "App.js"), stylesheetFixturePeers + '\nimport "./App.css"; import("./assets/feed.js");');
  writeFileSync(join(directory, "App.css"), `${root} .home{display:block}`);
  writeFileSync(join(assets, "feed.js"), 'import "./feed.css"; import "./panel.CSS";');
  const panel = join(assets, "panel.CSS");
  const feed = join(assets, "feed.css");
  writeFileSync(panel, `${root} .panel{display:block}`);
  for (const selector of [
    ".global",
    "[data-od-product=other] .item",
    ":where([data-od-product=game], .outside) .item",
    `${root} + .outside`,
    `:is(${root} .rail,${root} .stage)`,
  ]) {
    writeFileSync(feed, `@media (width < 600px){${root} .item,${selector}{display:none}}`);
    await assert.rejects(checkDist(directory), /feed\.css .*needs an outer Game anchor/);
  }
  writeFileSync(feed, `${root} :is(.rail,.stage){display:none}@keyframes game-fade{to{opacity:0}}`);
  assert.equal(await checkDist(directory), 5);
  writeFileSync(panel, ".outside{display:block}");
  await assert.rejects(checkDist(directory), /panel\.CSS .*needs an outer Game anchor/);
});

test("the Game graph rejects CSS imports that bypass the module loader", async (t) => {
  const directory = temporaryDirectory(t);
  const probe = join(directory, "probe.js");
  const css = "studio/src/legacy-shell/forbidden.css";
  mkdirSync(join(directory, dirname(css)), { recursive: true });
  writeFileSync(join(directory, css), '.shell { display: block; }');
  writeFileSync(probe, 'import "./probe.css";');
  writeFileSync(join(directory, "probe.css"), `@import "./${css}";`);
  await assert.rejects(buildFixture(probe), /Legacy Studio, editor, auth, or campaign input.*legacy-shell\/forbidden\.css/s);
});

test("the Game graph allows Studio Game sources and rejects other Motion modules", async (t) => {
  const directory = temporaryDirectory(t);
  const probe = join(directory, "probe.js");
  const motion = join(directory, "studio/src/motion");
  mkdirSync(join(motion, "game"), { recursive: true });
  writeFileSync(join(motion, "game", "model.ts"), "export const value = 1;");
  writeFileSync(join(motion, "reporting.ts"), "export const value = 2;");
  writeFileSync(probe, 'export { value } from "./studio/src/motion/game/model.ts";');
  await buildFixture(probe);
  writeFileSync(probe, 'export { value } from "./studio/src/motion/reporting.ts";');
  await assert.rejects(buildFixture(probe), /Legacy Studio, editor, auth, or campaign input.*motion\/reporting\.ts/s);
});

test("the Game graph rejects legacy assets inlined from import.meta.url", async (t) => {
  const directory = temporaryDirectory(t);
  const probe = join(directory, "probe.js");
  const asset = "studio/src/legacy-shell/forbidden.svg";
  mkdirSync(join(directory, dirname(asset)), { recursive: true });
  writeFileSync(join(directory, asset), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(probe, `export const url = new URL("./${asset}", import.meta.url);`);
  await assert.rejects(buildFixture(probe), /Legacy Studio, editor, auth, or campaign input.*legacy-shell\/forbidden\.svg/s);
});

test("a refused legacy shell navigation renders the existing Game home instead of a blank mount", async t => {
  const basePath = "/custom/game";
  const window = browser(t, basePath + "/explore");
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({
    product: manifest.name, basePath, state: { account: { state: "signed-out" } },
    handlers: { "chrome@1": { navigate: () => hostErr("POLICY_DENIED", "Unavailable") } },
  });
  const { mount } = await import(entry);
  let handle;
  await act(async () => { handle = await mount(element, host.context()); });
  try {
    await act(async () => { await delay(100); });
    assert.ok(element.querySelector(".om-super-agent"));
    assert.equal(window.location.pathname, basePath + "/explore");
  } finally {
    await act(async () => handle.unmount());
  }
});

test("GuestSignInLayer & GuestSignInModal start inside the click gesture, render OpenDesignLoadingMark, honor retry/failed contracts, recover under StrictMode, and close on bfcache pageshow", async t => {
  await import(entry);
  const dir = mkdtempSync(join(import.meta.dirname, ".game-guest-signin-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const probe = join(dir, "probe.mjs");
  const outDir = join(dir, "dist");
  writeFileSync(probe, `
    export { GuestSignInLayer, preloadGuestSignInModal } from "../src/GuestSignInLayer.tsx";
    export { GuestSignInModal } from "../src/GuestSignInModal.tsx";
    export { bindGameHost } from "../src/host/binding.ts";
    export { GameHostProvider } from "../src/host/context.tsx";
    export { gameI18n } from "../src/host/i18n/index.ts";
    export { showGuestPrompt, readGuestPrompt, subscribeGuestPrompt } from "../src/host/account/guestPrompt.ts";
    export { usesEmbeddedGuestSignIn } from "../../../studio/src/motion/entitlementModalBus.ts";
  `);
  await buildFixture(probe, { outDir, write: true });
  const rootUrl = pathToFileURL(realpathSync(outDir) + "/");
  const cssImports = stubCssImports(rootUrl);
  t.after(() => cssImports.deregister());
  const mod = await import(new URL("App.js", rootUrl).href);

  const window = browser(t);
  const container = window.document.body.appendChild(window.document.createElement("div"));
  const lifetime = new AbortController();
  const fakeHost = {
    root: container,
    portalRoot: container,
    signal: lifetime.signal,
    tracking: { track() {}, flush() {} },
    route: { current: () => new URL("http://localhost/studios/game") },
  };
  const unbind = mod.bindGameHost(fakeHost);
  t.after(() => {
    lifetime.abort();
    unbind();
  });

  await mod.preloadGuestSignInModal();
  const reactRoot = createRoot(container);

  // 1. Synchronous click-gesture start + synchronous .motion-loading with OpenDesignLoadingMark + bfcache pageshow close
  const loggedWarnings = [];
  const origError = console.error;
  console.error = (...args) => { loggedWarnings.push(args.map(String).join(" ")); };
  try {
    await act(async () => {
      reactRoot.render(
        createElement(
          StrictMode,
          null,
          createElement(
            mod.GameHostProvider,
            { value: fakeHost },
            createElement(mod.gameI18n.I18nProvider, { initialLocale: "en" }, createElement(mod.GuestSignInLayer)),
          ),
        ),
      );
    });

    assert.equal(mod.usesEmbeddedGuestSignIn(), false, "Game starts sign-in without a provider selection click");
    let startedSync = false;
    let overlayBeforeNav = false;
    let cancelled = 0;
    await act(async () => {
      mod.showGuestPrompt({
        hookId: "studio_generate",
        entryId: "game-entry-1",
        cancel: () => { cancelled++; },
        start: async ({ redirecting }) => {
          startedSync = true;
          redirecting(async () => {});
          overlayBeforeNav = Boolean(
            container.querySelector(".motion-loading[data-full-page] .motion-loading-mark[data-opendesign-loading] img"),
          );
          return "redirect";
        },
      });
    });

    assert.equal(startedSync, true, "prompt.start runs synchronously inside showGuestPrompt");
    assert.equal(overlayBeforeNav, true, ".motion-loading and OpenDesignLoadingMark flush synchronously before navigation");
    assert.equal(container.querySelector(".motion-loading-label")?.textContent, "Connecting…");
    assert.deepEqual(loggedWarnings, [], "no flushSync lifecycle warning");

    await act(async () => {
      window.dispatchEvent(Object.assign(new window.Event("pageshow"), { persisted: true }));
    });
    assert.equal(cancelled, 1, "bfcache pageshow cancels prompt");
    assert.equal(mod.readGuestPrompt(fakeHost), null, "bfcache pageshow closes prompt");
    assert.equal(container.querySelector(".motion-loading"), null);

    // 2. Retry and failed outcomes keep prompt open & retryable without cancelling
    const outcomes = ["retry", "failed", "success"];
    let starts = 0;
    let retryCancelled = 0;
    await act(async () => {
      mod.showGuestPrompt({
        hookId: "community_signin",
        entryId: "game-entry-2",
        cancel: () => { retryCancelled++; },
        start: async () => {
          starts++;
          return outcomes.shift() ?? "success";
        },
      });
    });
    assert.equal(starts, 1);
    assert.equal(retryCancelled, 0);
    assert.ok(mod.readGuestPrompt(fakeHost), "retry keeps prompt mounted");
    const retryBtn = [...window.document.querySelectorAll('[role="status"] button')]
      .find(btn => btn.textContent?.includes("Try again"));
    assert.ok(retryBtn, "retry renders a Try again action");

    await act(async () => { retryBtn.click(); });
    assert.equal(starts, 2);
    assert.equal(retryCancelled, 0);
    assert.ok(mod.readGuestPrompt(fakeHost), "failed keeps prompt mounted with visible error toast");
    const errorAlert = window.document.querySelector('[role="alert"]');
    assert.match(errorAlert?.textContent ?? "", /Sign-in failed/);
    const errorRetryBtn = [...errorAlert.querySelectorAll("button")]
      .find(btn => btn.textContent?.includes("Try again"));
    assert.ok(errorRetryBtn, "failed error toast renders a Try again action");

    await act(async () => { errorRetryBtn.click(); });
    assert.equal(starts, 3);
    assert.equal(retryCancelled, 0);
    assert.equal(mod.readGuestPrompt(fakeHost), null, "success closes prompt cleanly");

    // 3. Standalone GuestSignInModal recovers cleanly under React <StrictMode>
    const attempts = [];
    let standaloneClosed = 0;
    let standaloneCancelled = 0;
    const standalonePrompt = {
      id: 99,
      hookId: "community_signin",
      entryId: "game-entry-strict",
      cancel: () => { standaloneCancelled++; },
      start: ({ signal }) => new Promise(resolve => { attempts.push({ signal, resolve }); }),
    };
    await act(async () => {
      reactRoot.render(
        createElement(
          StrictMode,
          null,
          createElement(
            mod.gameI18n.I18nProvider,
            { initialLocale: "en" },
            createElement(mod.GuestSignInModal, { prompt: standalonePrompt, onClose: () => { standaloneClosed++; } }),
          ),
        ),
      );
    });
    assert.equal(attempts.length, 2, "StrictMode remount re-initiates after aborting simulated unmount");
    assert.equal(attempts[0].signal.aborted, true);
    assert.equal(attempts[1].signal.aborted, false);
    await act(async () => {
      attempts[1].resolve("success");
      await Promise.resolve();
    });
    assert.equal(standaloneCancelled, 0);
    assert.equal(standaloneClosed, 1);

    // 4. Pre-existing guest prompt recovers under React <StrictMode> and avoids flushSync lifecycle warning
    // when prompt.start() invokes redirecting() synchronously during mount-time useEffect.
    await act(async () => {
      reactRoot.render(null);
    });
    const keepPromptSlotOpen = mod.subscribeGuestPrompt(fakeHost, () => {});
    const preMountAttempts = [];
    let preMountCancelled = 0;
    try {
      const shown = mod.showGuestPrompt({
        hookId: "studio_generate",
        entryId: "game-entry-premount-strict",
        cancel: () => { preMountCancelled++; },
        start: ({ signal, redirecting }) => new Promise(resolve => {
          preMountAttempts.push({ signal, resolve });
          redirecting(async () => {});
        }),
      });
      assert.equal(shown, true, "pre-existing guest prompt is stored before GuestSignInLayer mounts");
    } finally {
      keepPromptSlotOpen();
    }
    await act(async () => {
      reactRoot.render(
        createElement(
          StrictMode,
          null,
          createElement(
            mod.GameHostProvider,
            { value: fakeHost },
            createElement(mod.gameI18n.I18nProvider, { initialLocale: "en" }, createElement(mod.GuestSignInLayer)),
          ),
        ),
      );
    });
    assert.equal(preMountAttempts.length, 2, "StrictMode remount restarts pre-existing prompt cleanly after cleanup resets activeRef");
    assert.equal(preMountAttempts[0].signal.aborted, true);
    assert.equal(preMountAttempts[1].signal.aborted, false);
    assert.ok(container.querySelector(".motion-loading[data-full-page]"), "redirecting overlay renders on mount");
    assert.deepEqual(loggedWarnings, [], "no flushSync lifecycle warning during mount-time synchronous redirecting");
    await act(async () => {
      preMountAttempts[1].resolve("success");
      await Promise.resolve();
    });
    assert.equal(preMountCancelled, 0);
    assert.equal(mod.readGuestPrompt(fakeHost), null, "pre-existing prompt closes cleanly on success");
  } finally {
    console.error = origError;
    await act(async () => { reactRoot.unmount(); });
  }
});
