import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";

const native = "data:text/javascript," + encodeURIComponent(`
  export const net = {}, BrowserWindow = {}, session = {}, shell = {}, dialog = { async showMessageBox() {} };
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { projectId } = await import("../dist/project-route.js");
const { attachRecentProject } = await import("../dist/recent-project.js");
hooks.deregister();

const base = "https://open-design.ai/studio/";
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "recent-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = { session: { phase: "Active", activeAccountId: "account-private", hydrationId: 1 }, boot: { safeModeActive: false } };
  const opened = [], paths = [];
  const profile = {
    async fetch(url, options) {
      paths.push(url);
      assert.equal(options.credentials, "include");
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      return Response.json(url.endsWith("auth/me")
        ? { authenticated: true, user: { id: state.session.activeAccountId } } : { projects: [{ id: "p1" }] });
    },
  };
  function create() {
    const view = Object.assign(new EventEmitter(), { session: profile, getURL: () => base + "editor/p1?private=a#fragment" });
    const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => false });
    const resume = attachRecentProject(win, { dataRootDir: root, getState: () => state }, false, () => true, p => opened.push(p));
    return { view, win, resume };
  }
  const first = create();
  first.view.emit("did-navigate-in-page", {}, first.view.getURL(), true);
  const [name] = readdirSync(root);
  assert.ok(!name.includes("account-private"));
  return { create, state, opened, paths, path: join(root, name), profile };
}

it("resumes only the active account from disk after validating fresh access", async t => {
  const f = fixture(t);
  assert.doesNotMatch(readFileSync(f.path, "utf8"), /private|fragment|https/);
  const { resume, view } = f.create();
  view.getURL = () => base;
  assert.deepEqual(f.paths, []);
  await resume();
  assert.deepEqual(f.paths, [base + "auth/me", base + "api/projects"]);
  assert.deepEqual(f.opened.splice(0), [{ id: "p1" }]);
  f.state.session.activeAccountId = "other";
  await resume();
  assert.deepEqual(f.opened, []);
  assert.equal(f.paths.length, 2);
});

it("ignores corrupt, stale and future history and safe-mode opens", async t => {
  const f = fixture(t);
  f.state.boot.safeModeActive = true;
  await f.create().resume();
  f.state.boot.safeModeActive = false;
  const now = Date.now();
  for (const offset of [-31, 1]) {
    t.mock.method(Date, "now", () => now + offset * 86400_000);
    f.create().win.emit("focus");
    t.mock.restoreAll();
    const { view, resume } = f.create();
    view.getURL = () => base;
    await resume();
  }
  writeFileSync(f.path, "{");
  await f.create().resume();
  assert.deepEqual(f.paths, []);
  assert.deepEqual(f.opened, []);
});

it("blocks missing projects, wrong identities, failed requests and stale replies", async t => {
  const f = fixture(t);
  const original = f.profile.fetch;
  for (const [path, reply] of [
    ["projects", () => Response.json({ projects: [] })],
    ["projects", () => new Response("", { status: 403 })],
    ["projects", () => { throw Error(); }],
    ["auth/me", () => Response.json({ authenticated: true, user: { id: "other" } })],
  ]) {
    f.profile.fetch = (url, options) => url.endsWith(path) ? reply() : original(url, options);
    const { view, resume } = f.create();
    view.getURL = () => base;
    await resume();
  }
  f.profile.fetch = async (url, options) => {
    if (url.endsWith("projects")) f.state.session.hydrationId++;
    return original(url, options);
  };
  const last = f.create();
  last.view.getURL = () => base;
  await last.resume();
  assert.deepEqual(f.opened, []);
});

it("accepts only bounded project IDs on Studio routes", () => {
  assert.equal(projectId(base + "project/p_2-3/?session=private"), "p_2-3");
  assert.equal(projectId(base + "editor/p1#project/p1"), "p1");
  for (const path of ["editor/a/b", "editor/%2F", "editor/" + "a".repeat(129), "auth/editor/p1", "?project=p1"]) {
    assert.equal(projectId(base + path), undefined);
  }
  assert.equal(projectId("https://other.invalid/studio/editor/p1"), undefined);
});

it("keeps the last Studio project when an apps editor navigates or gains focus", async t => {
  const f = fixture(t);
  const { view, win, resume } = f.create();
  view.getURL = () => "https://apps.open-design.ai/editor/other";
  assert.equal(projectId(view.getURL()), "other");
  view.emit("did-navigate", {}, view.getURL(), 200);
  win.emit("focus");
  await resume();
  assert.deepEqual(f.opened, [{ id: "p1" }]);
});
