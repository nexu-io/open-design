import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";

const electron = "data:text/javascript," + encodeURIComponent(`
  export const app = {}, clipboard = {}, dialog = {}, Menu = {}, shell = {},
    net = {}, BrowserWindow = {}, session = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { Menu, shell, clipboard } = await import(electron);
const { attachContextMenu } = await import("../dist/context-menu.js");
hooks.deregister();

function fixture(zh = false) {
  let source = "https://open-design.ai/studio/project";
  const calls: string[] = [];
  const record = (text: string) => calls.push(text);
  shell.openExternal = async (text: string) => record(text);
  clipboard.writeText = record;
  const view = Object.assign(new EventEmitter(), {
    mainFrame: {}, getURL: () => source, isDestroyed: () => false,
    replaceMisspelling: record, pasteAndMatchStyle: () => record("plain"),
    session: { spellCheckerEnabled: true, addWordToSpellCheckerDictionary: record },
    downloadURL: record, copyImageAt: (x: number, y: number) => record([x, y].join()),
  });
  const win = Object.assign(new EventEmitter(), { webContents: view });
  attachContextMenu(win, zh, ["https://assets.open-design.ai"]);
  function show(input: object, defaultPrevented = false) {
    const actions = new Map<string, () => void>();
    Menu.buildFromTemplate = (items: Electron.MenuItemConstructorOptions[]) => ({
      popup() {
        for (const item of items) if (item.enabled) actions.set(item.label!, item.click as () => void);
      },
    });
    view.emit("context-menu", { defaultPrevented }, {
      frame: view.mainFrame, editFlags: {}, linkURL: "", dictionarySuggestions: [], ...input,
    });
    return actions;
  }
  return { show, calls, view, win, navigate: (url: string) => { source = url; } };
}

it("limits suggestions, adds unknown words without suggestions and honors edit flags", () => {
  const { show, calls, view } = fixture(true);
  const edit = { isEditable: true, misspelledWord: "wrod", spellcheckEnabled: true, editFlags: { canPaste: true } };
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
  assert.ok(!show({ linkURL, frame: {} }).has("Open in Browser"));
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
