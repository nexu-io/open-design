import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeCloud, readCloud, studio } from "../dist/cloud.js";
import { registerHooks } from "node:module";
import { it } from "node:test";

const electron = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter(), clipboard = {}, dialog = {}, Menu = {}, shell = {},
    net = {}, BrowserWindow = {}, session = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { app, Menu, shell, clipboard, dialog } = await import(electron);
const { attachContextMenu, configureSpelling } = await import("../dist/context-menu.js");
hooks.deregister();

function fixture(zh = false) {
  let source = "https://open-design.ai/studio/project";
  const calls: string[] = [];
  const record = (text: string) => calls.push(text);
  shell.openExternal = async (text: string) => record(text);
  clipboard.writeText = async (text: string) => record(text);
  const view = Object.assign(new EventEmitter(), {
    mainFrame: { url: source, detached: false, isDestroyed: () => false },
    getURL: () => source, isDestroyed: () => false, isCrashed: () => false,
    undo: () => record("undo"), redo: () => record("redo"), cut: () => record("cut"),
    copy: () => record("copy"), paste: () => record("paste"), selectAll: () => record("all"),
    replaceMisspelling: record, pasteAndMatchStyle: () => record("plain"),
    session: { spellCheckerEnabled: true, addWordToSpellCheckerDictionary: record },
    downloadURL: record, copyImageAt: (x: number, y: number) => record([x, y].join()),
  });
  const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => false, isEnabled: () => true });
  attachContextMenu(win, zh, ["https://assets.open-design.ai"]);
  function show(input: object, defaultPrevented = false) {
    const actions = new Map<string, () => void>();
    Menu.buildFromTemplate = (items: Electron.MenuItemConstructorOptions[]) => ({
      popup() {
        for (const item of items) if (item.enabled) actions.set(item.label!, item.click as () => void);
      },
    });
    view.emit("context-menu", { defaultPrevented }, {
      frame: view.mainFrame, frameURL: source, selectionText: "", editFlags: {}, linkURL: "", dictionarySuggestions: [], ...input,
    });
    return actions;
  }
  return { show, calls, view, win, navigate: (url: string) => { source = url; } };
}

it("limits suggestions, adds unknown words without suggestions and honors edit flags", () => {
  const { show, calls, view } = fixture(true);
  const edit = { isEditable: true, misspelledWord: "wrod", editFlags: { canPaste: true } };
  const actions = show({ ...edit, dictionarySuggestions: ["word", "2", "3", "4", "5", "6"] });
  assert.deepEqual([...actions.keys()], ["word", "2", "3", "4", "5", "加入词典", "粘贴", "粘贴为纯文本"]);
  actions.get("word")!();
  show(edit).get("加入词典")!();
  actions.get("粘贴为纯文本")!();
  assert.deepEqual(calls, ["word", "wrod", "plain"]);
  view.session.spellCheckerEnabled = false;
  assert.deepEqual([...show(edit).keys()], ["粘贴", "粘贴为纯文本"]);
  assert.equal(show({ isEditable: true }).size, 0);
  assert.equal(show(edit, true).size, 0);
});

it("restricts external actions and rebuilds billing links only for the Studio main frame", () => {
  const { show, calls, navigate } = fixture();
  const handoff = "https://open-design.ai/studio/auth/upgrade-handoff";
  for (const linkURL of ["http://example.org", "file:///local", "javascript:void(0)", "https://user@example.org",
    "https://apps.open-design.ai/a", "https://open-design.ai./studio/", "https://open-design.ai/studio/auth/login",
    handoff + "?billing=other", handoff + "?targetPath=//example.org"]) {
    assert.ok(!show({ linkURL }).has("Open in Browser"));
  }
  const linkURL = handoff + "?billing=recharge&expectedSession=discard&ticket=discard";
  assert.ok(!show({ linkURL, frame: { url: "about:srcdoc", isDestroyed: () => false }, frameURL: "about:srcdoc" }).has("Open in Browser"));
  const open = show({ linkURL }).get("Open in Browser")!;
  open();
  open();
  const external = show({ linkURL: "https://example.org/" });
  external.get("Copy Link")!();
  navigate("https://open-design.ai/studio/other");
  external.get("Open in Browser")!();
  assert.deepEqual(calls, [handoff + "?billing=recharge&requireAuth=1", "https://example.org/"]);
});

it("offers image saving only for eligible download origins and cleans up on close", () => {
  const { show, calls, win, view } = fixture();
  const image = { mediaType: "image", hasImageContents: true, x: 8, y: 9 };
  for (const srcURL of ["https://example.org/a", "blob:https://example.org/a", "data:,", "http://assets.open-design.ai/a"]) {
    assert.deepEqual([...show({ ...image, srcURL }).keys()], ["Copy Image"]);
  }
  const srcURL = "https://assets.open-design.ai/a";
  const actions = show({ ...image, srcURL });
  actions.get("Copy Image")!();
  actions.get("Save Image As…")!();
  assert.deepEqual(calls, ["8,9", srcURL]);
  win.emit("closed");
  assert.equal(view.listenerCount("context-menu"), 0);
});

for (const platform of ["darwin", "win32", "linux"]) {
  it("configures all new spelling sessions on " + platform, t => {
    t.mock.property(process, "platform", platform);
    t.after(() => app.removeAllListeners());
    configureSpelling();
    for (const partition of ["persist:studio", "transfer", "offline", "login-test"]) {
      const profile = {
        partition, spellCheckerEnabled: true, languages: ["en-US"],
        setSpellCheckerLanguages(languages: string[]) { this.languages = languages; },
      };
      app.emit("session-created", profile);
      assert.equal(profile.spellCheckerEnabled, platform === "darwin");
      assert.deepEqual(profile.languages, platform === "darwin" ? ["en-US"] : []);
    }
  });
}

it("copies only rebuilt billing URLs and rejects authentication and malformed payment links", () => {
  const { show, calls } = fixture();
  const root = "https://open-design.ai";
  const handoff = root + "/studio/auth/upgrade-handoff";
  show({ linkURL: handoff + "?billing=recharge&expectedSession=discard&ticket=discard#discard" }).get("Copy Link")!();
  show({ linkURL: root + "/zh/pricing?plan=pro&code=discard" }).get("Copy Link")!();
  assert.deepEqual(calls, [handoff + "?billing=recharge&requireAuth=1", root + "/zh/pricing?plan=pro"]);
  for (const linkURL of [handoff + "?billing=invalid", root + "/pricing?requireAuth=1", root + "/studio/auth/login",
    root + "/studio/auth/callback?code=discard", root + "/studio/%61uth/login", "https://apps.open-design.ai/auth/login"]) {
    assert.equal(show({ linkURL }).size, 0);
  }
});

it("blocks browser and download actions from child frames and rejects stale callbacks", () => {
  const { show, view, win, calls } = fixture();
  const input = { linkURL: "https://example.org/", mediaType: "image", hasImageContents: true,
    srcURL: "https://assets.open-design.ai/a", isEditable: true, editFlags: { canPaste: true } };
  assert.equal(show({ ...input, frame: null }).size, 0);
  assert.equal(show({ ...input, frameURL: "about:blank" }).size, 0);
  for (const url of ["about:srcdoc", "https://example.org/", view.mainFrame.url]) {
    const frame = { ...view.mainFrame, url };
    const actions = show({ ...input, frame, frameURL: url });
    assert.deepEqual([...actions.keys()], ["Paste", "Paste as Plain Text", "Copy Image", "Copy Link"]);
    frame.url += "#changed";
    for (const run of actions.values()) run();
  }
  for (const disable of [
    () => { win.isEnabled = () => false; }, () => { win.isDestroyed = () => true; },
    () => { view.isCrashed = () => true; }, () => { view.isDestroyed = () => true; },
    () => { view.mainFrame.detached = true; }, () => { view.mainFrame.isDestroyed = () => true; },
  ]) {
    const actions = show(input);
    assert.equal(actions.size, 6);
    disable();
    assert.equal(show(input).size, 0);
    for (const run of actions.values()) run();
    win.isEnabled = () => true;
    win.isDestroyed = view.isDestroyed = view.isCrashed = view.mainFrame.isDestroyed = () => false;
    view.mainFrame.detached = false;
  }
  assert.deepEqual(calls, []);
});

it("executes each enabled editing command and skips canvas and blank selections", () => {
  const { show, calls } = fixture();
  const editFlags = { canUndo: true, canRedo: true, canCut: true, canPaste: true, canSelectAll: true, canCopy: true };
  for (const run of show({ isEditable: true, editFlags }).values()) run();
  show({ selectionText: "selected", editFlags }).get("Copy")!();
  assert.deepEqual(calls, ["undo", "redo", "cut", "copy", "paste", "plain", "all", "copy"]);
  assert.equal(show({ selectionText: "  ", editFlags }).size, 0);
  assert.equal(show({ mediaType: "canvas", selectionText: "selected", editFlags }).size, 0);
});

it("reports browser failures without including the URL or exception", async () => {
  const { show } = fixture();
  const errors: string[] = [];
  dialog.showErrorBox = (_title: string, message: string) => errors.push(message);
  shell.openExternal = async () => { throw Error("private"); };
  show({ linkURL: "https://open-design.ai/pricing?plan=plus" }).get("Open in Browser")!();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ["Could not open the browser. Please visit open-design.ai/pricing."]);
});

it("limits HTTP preview opening and image saves to the active loopback Studio", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "context-cloud-")));
  t.after(() => {
    initializeCloud(root, true);
    rmSync(root, { recursive: true, force: true });
  });
  const { calls, view, navigate, show } = fixture();
  const preview = "api/projects/a/raw?path=example.png";
  const image = { mediaType: "image", hasImageContents: true };
  for (const id of ["production", "test", "local"] as const) {
    readCloud(root, false).save!(id);
    initializeCloud(root, false);
    navigate(studio);
    view.mainFrame.url = studio;
    for (const base of ["http://127.0.0.1:5173/", "http://127.0.0.1:5174/", "http://localhost:5173/",
      "http://127.1:5173/", "http://user@127.0.0.1:5173/", "http://example.org/"]) {
      const linkURL = base + preview + "&discard=1#discard";
      const srcURL = base + "image.png";
      const menu = show({ ...image, srcURL, linkURL });
      const allowed = base === studio;
      assert.equal(menu.has("Open in Browser"), allowed);
      assert.equal(menu.has("Save Image As…"), allowed);
      if (allowed) {
        menu.get("Open in Browser")!();
        menu.get("Save Image As…")!();
        assert.deepEqual(calls, [studio + preview, srcURL]);
      }
    }
  }
});
