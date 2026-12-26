import assert from "node:assert/strict";
import { app, BrowserWindow, dialog, Notification, session } from "electron";
import { join } from "node:path";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { deriveAccountKey, desktopOptions } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { projectsFor } from "../../../dist/project-windows.js";
import { attachStudio, studio } from "../../../dist/studio.js";
import { checkForUpdate } from "../../../dist/updater.js";
import { taskNotificationsEnabled } from "../../../dist/preferences.js";
import { loopback } from "../../update-source.mjs";
import { fixture, taskPage } from "./studio.mjs";

const { root, axes, restart, output, shots } = JSON.parse(process.env.OD_RISK);
const { login, activity, draft } = axes;
const count = Number(axes.windows);
const dirty = draft === "unsent";
const jobs = activity === "jobs";
const grant = jobs || login === "switched";
const expected = login === "switched" ? "B" : "A";
const step = (name, status = "pass", shot = null) => appendFileSync(join(root, "steps"), JSON.stringify({ name, status, shot,
  assertion: shot ? "Captured the visible window at " + name :
    name.startsWith("Electron with") || name.startsWith("trigger from") || name.startsWith("Simulated") ? undefined : name }) + "\n");
let phase = "start local HTTPS fixture";
const exit = app.exit.bind(app);
const requestQuit = app.quit.bind(app);
function fail(error) {
  const line = error?.stack?.split("\n").find(frame => frame.includes("case.mjs:") && !frame.includes("at until "))?.match(/case\.mjs:(\d+)/)?.[1];
  step(phase + (line ? " (case.mjs line " + line + ")" : ""), "fail");
  exit(1);
}
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
const state = await fixture();
const upgrades = new WeakMap();
// The unpackaged shell has no feed or job grant. Inject those two test inputs
// at the same boundary as project-windows-smoke without changing production.
globalThis.risk = { upgrades, source: grant ? state.source : null };
registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.endsWith("/account-windows.js") && ["./updater.js", "./desktop-jobs.js"].includes(name)) {
      const mod = next(name, context).url;
      const source = name === "./updater.js"
        ? "export function attachUpdater(win, runtime, quit) { globalThis.risk.upgrades.set(win, quit); }"
        : `import { desktopJobs as create } from "${mod}";
           export const desktopJobs = runtime => create(runtime, globalThis.risk.source);`;
      return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
    }
    return next(name, context);
  },
});
const { openAccountWindows } = await import("../../../dist/account-windows.js");
const js = (win, code) => win.webContents.executeJavaScript(code, true);
const windows = [];
const live = () => windows.filter(w => !w.isDestroyed());
// Capture only the app content, never a desktop, URL bar or system dialog.
// The local page renders no identity, request parameters or filesystem paths.
async function capture(stage, group = live()) {
  if (!group.length) return step(stage + " missing window", "fail");
  const files = await Promise.all(group.map(async (win, i) => {
    const file = shots + "/" + stage.replaceAll(" ", "-") + "-" + (i + 1) + ".jpg";
    let timer;
    try {
      const view = win.webContents;
      if (!view.getURL().startsWith(studio)) throw Error("Unexpected page");
      const frame = await Promise.race([
        js(win, "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))")
          .then(() => view.capturePage(undefined, { stayHidden: true, stayAwake: true })),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Timeout")), 1200); }),
      ]);
      if (frame.isEmpty()) throw Error("Empty frame");
      const image = frame.resize({ width: 720, quality: "best" });
      const sample = image.resize({ width: 60 }).toBitmap();
      if (!sample.some((n, offset) => offset % 4 === 0 && Math.abs(n - sample[0]) > 24)) throw Error("Blank frame");
      const bytes = image.toJPEG(82);
      if (!bytes.length) throw Error("Encoding failed");
      mkdirSync(join(output, shots), { recursive: true });
      writeFileSync(join(output, file), bytes);
      return file;
    } catch {
      return null;
    } finally { clearTimeout(timer); }
  }));
  files.forEach((file, i) => {
    const name = stage + " · window " + (i + 1);
    if (file) step(name, "pass", file);
    else step(name + " · screenshot failed", "fail");
  });
}
const bound = new WeakMap();
const questions = [], prompts = [], notices = [], notes = [];
let choice = "keep";
let runtime;
const terminated = Promise.withResolvers();
const metadata = join(root, "studio-profiles.json");
const marker = join(root, "installed");
const route = i => jobs && i === count - 1 ? taskPage : studio + "editor/p" + i;
// In two-window cases the only draft is in the sibling, beyond a clean primary.
const text = i => dirty && (count !== 2 || i === 1) ? "unsent-" + i + "-草稿" : "";
async function until(test) {
  for (let n = 0; n < 400; ++n) {
    if (await test()) return;
    await delay(10);
  }
  throw Error("Condition not observed");
}
async function loaded(win, url) {
  await until(() => !win.isDestroyed() && win.webContents.getURL() === url && !win.webContents.isLoadingMainFrame());
  assert.equal(await js(win, "!!document.querySelector('textarea')"), true);
}
function create(profile, signIn, ready) {
  // Keep sibling surfaces painting even when the actor is in front.
  const offset = live().length * 64;
  const win = new BrowserWindow({ show: false, x: offset, y: offset, webPreferences: {
    session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
  } });
  windows.push(win);
  bound.set(win, { signIn, ready });
  return { win, open: attachStudio(win, false, signIn) };
}
function configure() {
  Notification.isSupported = () => true;
  Notification.prototype.show = function () { notes.push(this); };
  Notification.prototype.close = function () {};
  dialog.showErrorBox = () => fail(Error("unexpected error box"));
  dialog.showMessageBox = async (win, options) => {
    const first = options.buttons?.[0];
    if (first === "Switch Account" || first === "Later") {
      questions.push([win.id, first]);
      return { response: first === "Later" ? Number(choice === "install") : Number(choice === "decline") };
    }
    if (options.buttons) fail(Error("unexpected question"));
    notices.push(options.message);
    return { response: 0 };
  };
  dialog.showMessageBoxSync = (win, options) => {
    const button = options.buttons[1];
    prompts.push([win.id, button]);
    if (button === "Quit") return Number(choice === "quit");
    if (button === "Discard and leave") return Number(["discard", "quit", "wait"].includes(choice));
    if (options.buttons[0] === "Wait for downloads") return 0;
    fail(Error("unexpected prompt"));
  };
  app.quit = () => terminated.resolve();
}
async function identity(win, user) {
  assert.equal(runtime.getState().session.activeAccountId, user);
  assert.equal(JSON.parse(readFileSync(metadata)).data.active, user);
  assert.equal(await js(win, "document.body.dataset.user"), user);
  const cookies = await win.webContents.session.cookies.get({ name: "om_session", url: studio });
  assert.equal(cookies.length, 1);
  assert.ok(cookies[0].value.startsWith("fixture-" + user + "-"));
  assert.equal(await js(win, "localStorage.owner"), user);
}
async function inspect(group, user) {
  assert.deepEqual(live().map(w => w.id), group.map(w => w.id));
  assert.equal(BrowserWindow.getAllWindows().length, group.length);
  for (const [i, win] of group.entries()) {
    assert.ok(win.isEnabled() && bound.get(win).ready() && !win.webContents.isCrashed());
    assert.equal(win.webContents.getURL(), route(i));
    assert.equal(win.webContents.session, group[0].webContents.session);
    await identity(win, user);
    assert.equal(await js(win, "document.querySelector('textarea').value"), text(i));
    assert.equal(await js(win, "document.querySelector('textarea').focus(); document.activeElement.tagName"), "TEXTAREA");
  }
}
async function loginFrom(win, user, switching, mode) {
  state.next = user;
  choice = mode;
  const before = state.browsers;
  const asked = questions.length;
  bound.get(win).signIn(switching);
  await until(() => win.isDestroyed() || bound.get(win).ready());
  if (switching) assert.deepEqual(questions.slice(asked), [[win.id, "Switch Account"]]);
  assert.equal(state.browsers - before, mode === "decline" ? 0 : 1);
}
async function switchTo(win, user) {
  const old = live(), profile = win.webContents.session;
  await loginFrom(win, user, true, "discard");
  await until(() => live().length === 1 && bound.get(live()[0]).ready());
  const next = live()[0];
  await loaded(next, studio);
  assert.ok(old.every(w => w.isDestroyed()));
  assert.notEqual(next.webContents.session, profile);
  assert.equal(await js(next, "localStorage.owner"), user === "A" ? "A" : undefined);
  assert.equal(await js(next, "document.querySelector('textarea').value"), "");
  await js(next, "localStorage.owner = document.body.dataset.user");
  await identity(next, user);
  return next;
}
async function groupFor(first) {
  await first.loadURL(route(0));
  for (let i = 1; i < count; i++) {
    projectsFor(first).open(studio + "editor/p" + i);
    const next = live()[i];
    await loaded(next, studio + "editor/p" + i);
    if (jobs && i === count - 1) await next.loadURL(taskPage);
  }
  const group = live();
  assert.equal(group.length, count);
  for (const [i, win] of group.entries()) {
    await loaded(win, route(i));
    if (text(i)) {
      await js(win, "document.querySelector('textarea').focus()");
      await win.webContents.insertText(text(i));
    }
  }
  return group;
}
async function expire(group) {
  state.expired = state.serial;
  for (const win of group) assert.equal(await js(win, "fetch('/studio/auth/me').then(r=>r.status)"), 401);
  await inspect(group, expected);
}
async function reauthenticate(group, actor) {
  const start = prompts.length;
  const before = state.serial;
  await loginFrom(actor, expected, false, "keep");
  assert.equal(state.serial, before + 1);
  for (const [i, win] of group.entries()) {
    await loaded(win, route(i));
    assert.equal(await js(win, "fetch('/studio/auth/me').then(r=>r.status)"), 200);
  }
  assert.equal(prompts.length - start, group.filter((_, i) => text(i)).length);
  await inspect(group, expected);
}
function discards(group) {
  return group.filter((_, i) => text(i)).map(win => [win.id, "Discard and leave"]);
}
async function quit(group, actor) {
  const attempt = async mode => {
    choice = mode;
    const start = prompts.length;
    actor.focus();
    await until(() => actor.isFocused());
    requestQuit();
    await until(() => runtime.getState().quit.phase === (mode === "quit" ? "Terminated" : "Idle"));
    return prompts.slice(start);
  };
  phase = "cancel quit and retain every editor";
  assert.equal((await attempt("keep"))[0][1], dirty ? "Discard and leave" : "Quit");
  await inspect(group, expected);
  step(phase);
  await capture("quit cancelled", group);
  phase = "confirm quit only after individual discard consent";
  // Once consent succeeds, flush is the last asynchronous boundary before
  // destruction. There is no window to capture after a successful quit.
  const cookies = group[0].webContents.session.cookies;
  const flush = cookies.flushStore.bind(cookies);
  cookies.flushStore = async () => {
    const result = await flush();
    await capture("quit confirmed before close", group);
    return result;
  };
  const actual = await attempt("quit");
  assert.deepEqual(actual, [...discards(group), [group[0].id, "Quit"]]);
  await terminated.promise;
  assert.equal(live().length, 0);
}
async function update(group, actor) {
  step("Simulated macOS feed and installer, real shell restart checks");
  const feed = await loopback(Buffer.from("fixture"), "1.0.0-beta.10");
  const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.9" };
  let installs = 0;
  const check = () => checkForUpdate(actor, runtime, upgrades.get(actor), feed.source, target, async staged => ({
    async install() {
      assert.equal(live().length, 0);
      installs++;
      writeFileSync(marker, "installed");
      await staged.dispose();
    },
    async recheck() { await capture("update confirmed before restart", group); }, discard: staged.dispose,
  }), true, async () => {});
  phase = "cancel loopback update and retain every editor";
  choice = "later";
  await check();
  assert.deepEqual(questions.at(-1), [actor.id, "Later"]);
  assert.equal(installs, 0);
  await inspect(group, expected);
  step(phase);
  await capture("update cancelled", group);
  phase = dirty ? "veto restart without offering discard" : "confirm restart and flush before simulated install";
  choice = "install";
  const start = prompts.length;
  const id = actor.id;
  await check();
  feed.close();
  assert.deepEqual(questions.slice(-2), [[id, "Later"], [id, "Later"]]);
  assert.equal(prompts.length, start);
  assert.equal(installs, dirty ? 0 : 1);
  if (dirty) {
    assert.match(notices.at(-1), /Update paused/);
    await inspect(group, expected);
  } else await terminated.promise;
}
async function download(group, actor) {
  const file = join(root, "export.txt");
  const view = group.at(-1).webContents;
  const done = Promise.withResolvers();
  const started = Promise.withResolvers();
  view.session.once("will-download", (_, item, owner) => {
    assert.equal(owner, view);
    item.setSavePath(file);
    started.resolve();
    item.once("done", (_, result) => done.resolve(result));
  });
  await js(group.at(-1), "document.querySelector('a').click()");
  await state.download.promise;
  await started.promise;
  await capture("download in progress", group);
  choice = "wait";
  const start = prompts.length;
  actor.focus();
  requestQuit();
  await until(() => runtime.getState().quit.phase === "Idle");
  assert.deepEqual(prompts.slice(start, -1), discards(group));
  assert.equal(prompts.at(-1)[1], "Cancel downloads and quit");
  await inspect(group, expected);
  await capture("quit cancelled during download", group);
  state.release.resolve();
  assert.equal(await done.promise, "completed");
  assert.equal(readFileSync(file, "utf8"), "x".repeat(32768) + "second");
}
async function startJob(win, resume = false) {
  await until(() => js(win, "!!window.odJobsV1"));
  assert.ok(taskNotificationsEnabled());
  const result = await js(win, `(async () => {
    window.channel = odJobsV1;
    window.call = action => fetch("/studio/motion-api/phase1/call", { method:"POST",
      body:JSON.stringify({ name:"openmotion_assets_use", channel:"gui", arguments:{ action, id:"render" } })
    }).then(r=>r.json());
    const { id } = ${resume ? '{ id: "render" }' : 'await call("generate")'};
    window.report = (state, seq) => channel.report({jobId:"opengame/image/"+id, state, seq});
    return (await report("RUNNING", 0)).ok;
  })()`);
  assert.ok(result);
  assert.equal(state.generates, 1);
}
async function finishJob(win) {
  win.isFocused = () => false;
  win.emit("blur");
  assert.ok(await js(win, "call('status').then(()=>report('SUCCEEDED',1)).then(r=>r.ok)"));
  assert.equal(notes.length, 1);
  let clicks = 0;
  win.focus = () => { clicks++; };
  notes[0].emit("click");
  assert.equal(clicks, 1);
  await js(win, "history.pushState({},'', '/studio/editor/retired')");
  await until(() => js(win, "!window.odJobsV1"));
  assert.equal(await js(win, `channel.report({jobId:"opengame/image/other",state:"RUNNING",seq:0}).then(r=>r.ok)`), false);
  notes[0].emit("click");
  assert.equal(clicks, 1);
  assert.equal(state.generates, 1);
  assert.equal(await js(win, "document.querySelector('textarea').value"), text(count - 1));
}
async function run() {
  await app.whenReady();
  configure();
  phase = "bootstrap isolated profile and local login";
  step("Electron with local Studio, browser, generation and native dialog substitutes" +
    (process.platform === "linux" ? " (OS sandbox off)" : ""));
  runtime = bootstrapDesktopShell(root);
  desktopOptions(root).save({ language: "en", confirmQuit: activity === "quit" });
  if (!restart) {
    const guest = crypto.randomUUID();
    const save = (file, data) => writeFileSync(file, JSON.stringify({ writerVersion: 1, minReaderVersion: 1, data }));
    save(metadata, { guest, active: "A", owner: deriveAccountKey("A") });
    save(join(root, "preferences.json"), { taskNotifications: grant, downloadNotifications: false });
    await session.fromPartition("persist:studio-v2-guest-" + guest).cookies.set({ url: studio, name: "om_session",
      value: "fixture-A-0", path: "/studio", secure: true, httpOnly: true, expirationDate: Date.now() / 1000 + 3600 });
  }
  if (restart && login === "expired") state.expired = 0;
  await openAccountWindows(root, runtime, create);
  let first = windows[0];
  await loaded(first, studio);
  if (restart) {
    phase = "fresh Electron process reopens correct profile and usable editor";
    assert.equal(readFileSync(marker, "utf8"), "installed");
    await identity(first, expected);
    if (login === "expired") {
      assert.equal(await js(first, "fetch('/studio/auth/me').then(r=>r.status)"), 401);
      await loginFrom(first, expected, false, "keep");
      await loaded(first, studio);
    }
    assert.equal(await js(first, "fetch('/studio/auth/me').then(r=>r.status)"), 200);
    await first.loadURL(route(0));
    await js(first, "document.querySelector('textarea').focus()");
    await first.webContents.insertText("ready");
    assert.equal(await js(first, "document.querySelector('textarea').value"), "ready");
    return;
  }
  await js(first, "localStorage.owner = document.body.dataset.user");
  await identity(first, "A");
  if (login === "switched") {
    phase = "initial switch isolates storage and retires original windows";
    // Observe an existing task (no generation request). The old account's
    // progress must clear before any replacement document starts loading.
    const bars = [];
    first.setProgressBar = value => bars.push(value);
    await first.loadURL(taskPage);
    await until(() => js(first, "!!window.odJobsV1"));
    assert.ok(await js(first, `odJobsV1.report({jobId:"opengame/image/existing",state:"RUNNING",seq:0}).then(r=>r.ok)`));
    assert.equal(bars.at(-1), 2);
    let cleared;
    first.webContents.on("did-start-navigation", event => {
      if (event.isMainFrame && event.url.startsWith("data:")) cleared = bars.at(-1);
    });
    await capture("before initial switch");
    first = await switchTo(first, "B");
    await capture("initial switch confirmed");
    assert.equal(cleared, -1);
    assert.equal(notes.length, 0);
    assert.equal(state.generates, 0);
    step("Outgoing task progress cleared before editor replacement");
  }
  step(phase);
  phase = "create distinct project windows and verify all unsent text";
  const group = await groupFor(first);
  const actor = !jobs && count === 3 && login === "valid" ? first : group.at(-1);
  await inspect(group, expected);
  step(phase);
  if (jobs) {
    await capture("before submission", group);
    phase = "authorize task channel and submit exactly once";
    await startJob(actor);
    await capture("task submitted", group);
    step(phase);
  }
  if (login === "expired" || login === "reauth") {
    phase = "API expiry keeps live editors and drafts";
    await expire(group);
    step(phase);
    if (login === "reauth") {
      phase = "refresh same account without losing drafts";
      await capture("before sign in", group);
      await reauthenticate(group, actor);
      await capture("signed in again", group);
      step(phase);
    }
  }
  await capture(jobs ? "before task verification" : "before " + activity, group);
  step("trigger from " + (actor === first ? "primary" : "secondary") + " window");
  phase = "idle editors remain usable";
  if (activity === "switch") {
    phase = "cancel account change and verify all windows remain usable";
    const user = expected === "A" ? "B" : "A";
    await loginFrom(actor, user, true, "decline");
    await capture("switch cancelled", group);
    await inspect(group, expected);
    if (dirty) {
      const start = prompts.length;
      await loginFrom(actor, user, true, "keep");
      await capture("discard cancelled", group);
      assert.equal(prompts.length - start, 1);
      await inspect(group, expected);
    }
    step(phase);
    phase = "confirm switch after explicit consent and verify account isolation";
    const start = prompts.length;
    await switchTo(actor, user);
    assert.deepEqual(prompts.slice(start), discards(group));
  } else if (activity === "quit") await quit(group, actor);
  else if (activity === "update") await update(group, actor);
  else if (activity === "download") {
    phase = "wait for in-flight download and verify complete bytes";
    await download(group, actor);
    await inspect(group, expected);
  } else if (jobs) {
    if (login === "expired") {
      phase = "revoke running task on cookie expiry without notifying";
      await actor.webContents.session.cookies.remove(studio, "om_session");
      await until(() => js(actor, "!window.odJobsV1"));
      assert.equal(await js(actor, "report('RUNNING',1).then(r=>r.ok)"), false);
      assert.equal(notes.length, 0);
      assert.equal(state.generates, 1);
      for (const [i, win] of group.entries()) {
        assert.equal(win.webContents.getURL(), route(i));
        assert.equal(await js(win, "document.querySelector('textarea').value"), text(i));
      }
      return;
    }
    if (login === "reauth") {
      phase = "retire pre-refresh channel without resubmission";
      if (dirty) {
        assert.equal(await js(actor, "report('RUNNING',1).then(r=>r.ok)"), false);
        assert.equal(await js(actor, "typeof window.odJobsV1"), "undefined");
        assert.equal(notes.length, 0);
        assert.equal(state.generates, 1);
        return inspect(group, expected);
      }
      assert.equal(await js(actor, "typeof window.channel"), "undefined");
      await startJob(actor, true);
    }
    phase = "verify task completion, notification target and revoked channel";
    await inspect(group, expected);
    await finishJob(actor);
  } else await inspect(group, expected);
}
run().then(async () => {
  step(phase);
  if (restart) await capture("final after restart");
  else if (activity === "switch") await capture("final after confirmed switch");
  else if (runtime.getState().quit.phase !== "Terminated") await capture("final " + activity);
  else step("All editor windows closed");
  writeFileSync(join(root, restart ? "reopened" : "complete"), "PASS " + (restart ? "restart" : "exercise"));
  if (runtime.getState().quit.phase === "Terminated") requestQuit();
  else exit(0);
}).catch(fail);
