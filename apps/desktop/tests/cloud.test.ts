import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { studioProfiles } from "@open-design/desktop-adapters";
import { app, cleanDocument, dialog, setup } from "./account-fixture.ts";
import { initializeCloud, loginRoute, readCloud, studio, studioBases } from "../dist/cloud.js";
import { configureDesktopPaths } from "../dist/startup.js";
import { browserTarget } from "../dist/external-link.js";
import { paymentUrl } from "../dist/payment.js";
import { isStudioSite, previewPatterns, projectId, recentProject, recentProjectUrl, studioRole } from "../dist/project-route.js";
import { attachProfileScript } from "../dist/profile-scripts.js";

const { cloudMenu } = await import("../dist/cloud-menu.js");
const { desktopJobs } = await import("../dist/desktop-jobs.js");
const { installStudioPermissions } = await import("../dist/studio.js");

const bases = {
  production: "https://open-design.ai/studio/",
  test: "https://open-design.powerformer.net/studio/",
  local: "http://127.0.0.1:5173/",
};

function directory(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "cloud-")));
  t.after(() => {
    initializeCloud(dir, true);
    rmSync(dir, { force: true, recursive: true });
  });
  return dir;
}

it("resolves a closed set before Chromium startup and reopens each original account store", t => {
  const dir = directory(t);
  const guests = new Map();
  const selection = readCloud(dir, false);
  for (const id of ["production", "test", "local", "production"] as const) {
    selection.save!(id);
    const paths = new Map();
    assert.equal(initializeCloud(dir, false).current, id);
    const root = configureDesktopPaths({
      getPath: () => dir, setPath(key, value) { paths.set(key, value); }, isReady: () => false,
    });
    assert.equal(paths.get("userData"), join(root, "profile"));
    assert.equal(paths.get("sessionData"), paths.get("userData"));
    if (id === "production") assert.equal(root, join(dir, "unified-v1"));
    const guest = studioProfiles(root).initial.guest;
    if (guests.has(id)) assert.equal(guest, guests.get(id));
    guests.set(id, guest);
    assert.equal(studio, bases[id]);
    assert.ok(loginRoute(studio + "auth/login?next=editor"));
    assert.equal(projectId(studio + "editor/a-1"), "a-1");
    assert.equal(projectId(studio + "project/a-1"), "a-1");
    assert.equal(recentProjectUrl({ id: "p1", kind: "tv" }),
      studio + (id === "local" ? "studios/tv/projects/p1" : "tv/projects/p1"));
    assert.equal(studioRole(studio + "api/projects/a/raw"), "preview");
    assert.equal(isStudioSite(studio + "api/projects/a/preview/index.html"), false);
    assert.equal(isStudioSite(studio + "%61uth/login"), false);
    assert.ok(previewPatterns().includes(studio + "api/projects/*/raw*"));
    assert.equal(isStudioSite("https://apps.open-design.ai/editor/foo"), id === "production");
    for (const base of Object.values(bases)) {
      assert.equal(loginRoute(base + "auth/login"), base === studio);
      assert.equal(isStudioSite(base), base === studio);
      assert.equal(projectId(base + "editor/item"), base === studio ? "item" : undefined);
      assert.deepEqual(recentProject(base + "agent/item"), base === studio ? { kind: "agent", id: "item" } : undefined);
      const payment = base + "auth/upgrade-handoff";
      assert.equal(!!paymentUrl(payment), id === "production" && base === studio);
      assert.equal(!!browserTarget(payment), id === "production" && base === studio);
    }
    assert.equal(!!browserTarget("https://open-design.ai/pricing"), id === "production");
    assert.equal(!!browserTarget(studio + "api/projects/a/raw?path=index.html"), true);
    if (id !== "production") {
      assert.equal(desktopJobs({}, {}), undefined);
      assert.deepEqual(studioBases(), [studio]);
      assert.equal(browserTarget("https://apps.open-design.ai/editor/foo"), undefined);
    }
  }
  assert.equal(new Set(guests.values()).size, 3);
});

it("ignores forged preferences, non-loopback hosts, credentials, ports and sibling origins", t => {
  const dir = directory(t);
  for (const value of ["../test", "https://example.org/", "constructor", { current: "test" }]) {
    writeFileSync(join(dir, "cloud-environment.json"), JSON.stringify({ data: value, writerVersion: 1, minReaderVersion: 1 }));
    assert.equal(initializeCloud(dir, false).current, "production");
  }
  readCloud(dir, false).save!("local");
  initializeCloud(dir, false);
  for (const bad of ["http://localhost:5173/", "http://127.0.0.1:5174/", "http://127.0.0.1:5173@evil.example/",
    "http://0.0.0.0:5173/", "http://[::1]:5173/", "http://user@127.0.0.1:5173/", "https://127.0.0.1:5173/"]) {
    assert.equal(isStudioSite(bad), false);
    assert.equal(loginRoute(bad + "auth/login"), false);
    assert.equal(browserTarget(bad + "api/projects/a/raw"), undefined);
  }
});

it("never selects a retired staging preference or grants an unrelated site editor permissions", t => {
  const dir = directory(t);
  writeFileSync(join(dir, "cloud-environment.json"), JSON.stringify({ data: "staging", writerVersion: 1, minReaderVersion: 1 }));
  assert.equal(initializeCloud(dir, false).current, "production");
  assert.equal(studio, bases.production);
  const selection = readCloud(dir, false);
  assert.throws(() => selection.save!("staging"));
  selection.save!("test");
  initializeCloud(dir, false);
  const profile = {
    setPermissionCheckHandler(fn) { this.check = fn; },
    setPermissionRequestHandler(fn) { this.request = fn; },
    registerPreloadScript(options) { this.options = options; },
  };
  const view = { getURL: () => studio, session: profile, isDestroyed: () => false, once() {} };
  installStudioPermissions(view);
  attachProfileScript(view, "./payment-preload.cjs", studioBases().map(base => base + "*"));
  assert.deepEqual(profile.options.matches, [bases.test + "*"]);
  for (const url of [bases.production, "https://apps-staging.open-design.ai/", studio.replace("https:", "http:"),
    studio.replace(".net/", ".net.evil/"), studio.replace("//", "//user@"), studio.replace(".net/", ".net:444/")]) {
    assert.equal(loginRoute(url + "auth/login"), false);
    assert.equal(isStudioSite(url), false);
    assert.equal(projectId(url), undefined);
    assert.equal(browserTarget(url), undefined);
    const details = { requestingUrl: url, isMainFrame: true };
    assert.equal(profile.check(view, "clipboard-sanitized-write", new URL(url).origin, details), false);
    profile.request(view, "clipboard-sanitized-write", allowed => assert.equal(allowed, false), details);
  }
});

it("returns to production even when the preference replacement is interrupted", t => {
  const dir = directory(t);
  const path = join(dir, "cloud-environment.json");
  const lock = join(dir, ".cloud-environment.json.od-lock.sqlite");
  const old = JSON.stringify({ data: "test", writerVersion: 1, minReaderVersion: 1 });
  writeFileSync(path, old);
  const selection = initializeCloud(dir, false);
  assert.equal(selection.current, "test");
  // Force the real storage adapter to fail before publishing its replacement.
  mkdirSync(lock);
  assert.throws(() => selection.save!("production"));
  assert.equal(readFileSync(path, "utf8"), old);
  rmSync(lock, { recursive: true });
  assert.equal(initializeCloud(dir, false).current, "production");
  assert.equal(studio, bases.production);
  readCloud(dir, false).save!("local");
  assert.equal(initializeCloud(dir, false).current, "local");
  readCloud(dir, false).save!("production");
  assert.equal(initializeCloud(dir, false).current, "production");
});

it("cancels a switch with an unsent editor and saves only on a successful restart", async t => {
  const dir = directory(t);
  const f = await setup(t, true);
  const win = f.window();
  const selection = readCloud(dir, false);
  const items = cloudMenu(win, false, selection)[0].submenu;
  assert.equal(items[0].enabled, false);
  assert.equal(items[1].label, "Test");
  assert.equal(items[2].enabled, false);
  assert.equal(items[2].click, undefined);
  assert.equal(items[2].label, "Staging (temporarily unavailable)");
  assert.equal(cloudMenu(win, true, selection)[0].submenu[2].label, "预发（暂不可用）");
  assert.equal(cloudMenu(win, true, selection)[0].submenu[1].label, "测试");
  assert.deepEqual(cloudMenu(win, true, readCloud(dir, true)), []);
  cleanDocument(win.webContents, true);
  const order: string[] = [];
  app.quit = () => { if (!win.isDestroyed()) f.quit(); };
  app.relaunch = () => order.push(readCloud(dir, false).current);
  dialog.showMessageBoxSync = () => { order.push("cancel"); return 0; };
  items[1].click();
  await tick();
  assert.deepEqual(order, ["cancel"]);
  assert.equal(readCloud(dir, false).current, "production");
  assert.equal(win.isDestroyed(), false);
  dialog.showMessageBoxSync = () => { order.push("discard"); return 1; };
  items[3].click();
  for (let i = 0; i < 10 && order.length < 3; i++) await tick();
  assert.deepEqual(order, ["cancel", "discard", "local"]);
});
