import { join, resolve } from "node:path";
import fs from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { attachStudio, studio, resumeExpiredStudio } from "../../../dist/studio.js";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { guardClose, confirmLeave } from "../../../dist/close.js";
import { hasUnsent } from "../../../dist/unsent.js";
import { JOB_REPORT_DOCUMENTS } from "@open-design/bridge-contract";
import { state, png, start } from "./fixture.mjs";
import { relay } from "./relay.mjs";
import { evidence } from "./evidence.mjs";
import { attachDownloads } from "../../../dist/downloads.js";
import { attachContextMenu } from "../../../dist/context-menu.js";
import { matrix } from "./matrix.mjs";
import { registerEditor, prepareRestart } from "../../../dist/update-restart.js";
import {
  app,
  Menu,
  clipboard,
  nativeImage,
  BrowserWindow,
  dialog,
  shell,
  nativeTheme,
} from "electron";
const { OUTPUT, PROFILE, LOCALE, THEME, WEB_SHA, CLIENT_SHA } = process.env;
const port = Number(process.env.PORT || 18780);
const zh = LOCALE === "zh-CN";
function check(value, reason) {
  if (!value) throw new Error(reason);
}
check(
  !process.env.GITHUB_ACTIONS && [WEB_SHA, CLIENT_SHA].every((v) => /^[a-f0-9]{40}$/.test(v)),
  "internal fixture and revisions required",
);
check(!resolve(OUTPUT).startsWith(process.cwd()), "external output required");
app.setPath("userData", PROFILE);
const listening = relay(port);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
app.on("window-all-closed", () => {});
const opened = [];
shell.openExternal = async (url) => {
  opened.push(url);
};
let logins = 0,
  prompts = 0,
  failed = false,
  runtime;
dialog.showMessageBoxSync = () => {
  prompts++;
  return 0;
};
const routes = JOB_REPORT_DOCUMENTS.filter((u) => u.startsWith(studio));
const prefix = LOCALE + "-" + THEME;
const root = join(OUTPUT, prefix);
fs.mkdirSync(root, { recursive: true });
const profiles = new Set();
function windowFor(partition) {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    autoHideMenuBar: true,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const w = win.webContents,
    profile = w.session;
  if (!profiles.has(profile)) {
    profiles.add(profile);
    profile.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, ({ url }, done) => {
      const u = new URL(url);
      done({
        cancel:
          ["http:", "https:", "ws:", "wss:"].includes(u.protocol) &&
          u.origin !== new URL(studio).origin,
      });
    });
  }
  guardClose(win, runtime, () => win.destroy());
  registerEditor(runtime, {
    win,
    idle: () => true,
    switching: () => false,
    retire: () => win.destroy(),
  });
  attachStudio(win, zh, () => {
    logins++;
  });
  return win;
}
let win;
const js = (code, target = win) => target.webContents.executeJavaScript(code);
async function until(test, reason, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return;
    await wait(80);
  }
  throw Error(reason);
}
const rich = ".om-sa-composer-editor[contenteditable=true]",
  media = "textarea.om-media-prompt";
const field = (sel) => "document.querySelector(" + JSON.stringify(sel) + ")";
const visible = (sel) => js(field(sel) + "?.getBoundingClientRect().width>0");
async function page(url, sel) {
  await win.loadURL(url);
  await until(
    () => js('document.body.innerText.length>100 && document.querySelectorAll("button").length>4'),
    "Studio did not render",
  );
  if (sel) await until(() => visible(sel), "editor selector");
  await wait(300);
  check(
    await js('document.documentElement.lang.startsWith("' + LOCALE.split("-")[0] + '")'),
    "locale",
  );
  check(
    await js('(document.documentElement.dataset.theme==="paper")===' + String(THEME === "light")),
    "theme",
  );
}
async function configure() {
  await win.loadURL(studio);
  await js(
    'localStorage.setItem("motion.studio.locale","' +
      LOCALE +
      '");localStorage.setItem("hf-studio-ui-preferences",JSON.stringify({theme:"' +
      THEME +
      '"}))',
  );
  await page(studio, rich);
}
async function type(sel, value) {
  await js(field(sel) + ".focus()");
  if (sel === media) await js(field(sel) + ".select()");
  await win.webContents.insertText(value);
  await wait(220);
  check((await read(sel)) === value, "editor value");
}
const read = (sel) => js("(" + field(sel) + ".value??" + field(sel) + ".innerText).trim()");
let steps, id, dimensions;
async function shot(name, target = win) {
  await wait(180);
  const file = id + "-" + name + ".png";
  target.moveTop();
  let bitmap;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      bitmap = await target.webContents.capturePage();
      break;
    } catch (e) {
      if (e.message !== "UnknownVizError" || attempt === 2) throw e;
      await wait(300);
    }
  }
  check(!bitmap.isEmpty(), "empty capture");
  fs.writeFileSync(join(root, file), bitmap.toPNG());
  steps.push({
    name,
    status: name === "failure" ? "fail" : "pass",
    assertion:
      name === "failure"
        ? "The expected screen or value was missing."
        : evidence(id, name, dimensions).assertion,
    shot: prefix + "/" + file,
  });
}
async function run(flow, key, fn, axes = {}) {
  const begin = Date.now();
  dimensions = axes;
  id = key;
  steps = [];
  function record(status, reason) {
    const row = {
      v: 1,
      features: [evidence(key, "result", axes).feature],
      id: "studio." + process.platform + "-" + process.arch + "." + prefix + "." + key,
      suite: "journey",
      flow,
      axes: {
        language: zh ? "zh" : "en",
        locale: LOCALE,
        theme: THEME,
        webCommit: WEB_SHA,
        backend: "local",
        authentication: "simulated",
        ...axes,
      },
      status,
      evidence: "electron",
      platform: process.platform + "-" + process.arch,
      commit: CLIENT_SHA,
      ms: Date.now() - begin,
      attempt: Number(process.env.STUDIO_ATTEMPT ?? 1),
      steps,
      reason,
    };
    fs.appendFileSync(join(OUTPUT, "results.jsonl"), JSON.stringify(row) + "\n");
    if (status === "pass") console.log("PASS " + row.id);
  }
  const timer = setTimeout(() => {
    record("fail", "timeout");
    app.exit(1);
  }, 30000);
  try {
    await fn();
    if (!key.startsWith("pair-")) await shot("result");
    record("pass");
  } catch (e) {
    failed = true;
    await shot("failure").catch(() => {});
    steps.push({ name: "assertion", status: "fail", shot: null });
    record(
      "fail",
      /^[a-zA-Z0-9 -]{1,70}$/.test(e.message) ? e.message : "renderer or navigation error",
    );
  } finally {
    clearTimeout(timer);
  }
}
async function pointer(selector, button = "left") {
  const pos = await js(
    `(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getBoundingClientRect().width>0);if(!el)return null;el.scrollIntoView({block:"center"});const r=el.getBoundingClientRect();return {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top+r.height/2)}})()`,
  );
  check(pos, "click target");
  win.focus();
  win.webContents.focus();
  await wait(180);
  for (const type of ["mouseMove", "mouseDown", "mouseUp"])
    win.webContents.sendInputEvent({ type, ...pos, button, clickCount: 1 });
}
const picture = 'img[src*="/assets/picture/"]';
async function transfers() {
  let items;
  const w = win.webContents;
  const downloads = attachDownloads(win, [], runtime);
  attachContextMenu(win, zh, []);
  Menu.prototype.popup = function () {
    items = this.items;
  };
  let file;
  w.session.on("will-download", (e, item, source) => {
    if (source === w && !e.defaultPrevented && file) item.setSavePath(file);
  });
  async function action(label) {
    items = undefined;
    await pointer(picture, "right");
    await until(() => items, "no native menu", 2300);
    const item = items.find((i) => i.label === label);
    check(item?.enabled, "menu item");
    item.click();
  }
  await run("download", "copy", async () => {
    await until(() => js(field(picture) + "?.naturalWidth===240"), "gallery preview");
    await action(zh ? "复制图片" : "Copy Image");
    await until(async () => {
      if (!(await clipboard.has("image/png"))) return false;
      const image = await (await clipboard.read())[0].getType("image/png");
      return nativeImage
        .createFromBuffer(Buffer.from(await image.arrayBuffer()))
        .toBitmap()
        .equals(nativeImage.createFromBuffer(png).toBitmap());
    }, "clipboard pixels");
  });
  for (const method of ["save", "download"])
    await run("download", method, async () => {
      file = join(PROFILE, method + ".png");
      if (method === "save") await action(zh ? "图片另存为…" : "Save Image As…");
      else {
        await page(studio + "create/text-to-image", media);
        const link = 'a[download][href*="/assets/picture/"]';
        await until(() => js("!!" + field(link)), "download link");
        await js(field(link) + ".click()");
      }
      await until(() => fs.existsSync(file) && downloads.directCount === 0, "download completion");
      check(fs.readFileSync(file).equals(png), "download bytes");
    });
  await run("native", "pricing", async () => {
    await pointer('a[href*="/pricing"]');
    await until(() => opened.length === 1, "browser handoff");
    check(/\/pricing\/?$/.test(new URL(opened[0]).pathname), "pricing destination");
  });
}

async function createProject() {
  await page(studio + "motion", ".om-studio-new-project-button");
  await shot("new");
  const number = state.projects.length;
  await pointer(".om-studio-new-project-button");
  await until(() => state.projects.length === number + 1, "new project request");
  const project = state.projects.at(-1);
  await until(() => js('location.pathname.endsWith("/editor/' + project.id + '")'), "editor route");
  await until(
    () =>
      js(
        '[...document.querySelectorAll("button")].some(b=>/Ask Agent|交给 Agent/.test(b.innerText))',
      ),
    "project controls",
  );
  await shot("editor");
  await js(
    '[...document.querySelectorAll("button")].find(b=>/Ask Agent|交给 Agent/.test(b.innerText)).click()',
  );
  await until(() => visible(rich), "project prompt");
  // A campaign can appear as the project handoff mounts. A DOM value alone
  // is insufficient evidence when a dialog is intercepting editor input.
  await wait(750);
  const dismiss = '[data-testid="magi2-launch-modal-close"]';
  if (await visible(dismiss)) {
    await pointer(dismiss);
    await until(async () => !(await visible(dismiss)), "dismiss campaign");
  }
  await until(
    () =>
      js(
        `(()=>{const el=${field(rich)};const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+10,r.top+10))})()`,
      ),
    "project editor obscured",
  );

  await type(rich, "Orchid " + project.title);
  check(await hasUnsent(win.webContents), "project draft");
  check(
    await js(field(rich) + '.matches(":focus")&&!document.querySelector("[role=dialog]")'),
    "project draft obscured",
  );
}
async function recovery() {
  await run("recover", "offline", async () => {
    state.offline = true;
    try {
      await win.loadURL(studio).catch(() => {});
      await until(
        () => js('location.protocol==="data:" && !!document.querySelector("main a")'),
        "offline retry",
      );
      await shot("disconnected");
    } finally {
      state.offline = false;
    }
    await pointer("main a");
    await until(() => visible(rich), "retry editor");
  });
  await run("login", "reauth", async () => {
    await page(studio + "create/text-to-image", media);
    await type(media, "Unsent orchid");
    state.expired = true;
    try {
      check(
        (await js('fetch("/studio/motion-api/account/summary").then(r=>r.status)')) === 401,
        "expiry response",
      );
      await shot("unauthorized");
      const before = logins;
      await js('window.open("/studio/auth/login")');
      await until(() => logins === before + 1, "reauth handoff");
    } finally {
      state.expired = false;
    }
    resumeExpiredStudio(win.webContents);
    check(
      await js(
        'fetch("/studio/motion-api/account/summary").then(r=>r.json()).then(r=>r.user.name==="Amber")',
      ),
      "session resume",
    );
    check(
      (await read(media)) === "Unsent orchid" && (await hasUnsent(win.webContents)),
      "reauth draft",
    );
  });
}
async function second() {
  const original = win;
  win = windowFor("persist:studio");
  try {
    await createProject();
    check(state.projects.length === 2, "project count");
    check((await read(rich)) === "Orchid Violet", "second project");
    check(
      (await js(field(rich) + ".innerText.trim()", original)) === "Orchid Dawn",
      "cross-window draft",
    );
    await shot("original", original);
  } finally {
    const other = win;
    win = original;
    other.destroy();
  }
}
async function identity() {
  const sample = state.assets.find((a) => a.modality === "image");
  const original = win;
  await run("account", "switch", async () => {
    state.user = "Blue";
    state.assets = [];
    state.jobs = [];
    win = windowFor("persist:blue");
    await configure();
    await until(
      () =>
        js(
          '[...document.querySelectorAll(".om-avatar")].some(el=>el.innerText.trim()==="B" && el.getBoundingClientRect().width>0)',
        ),
      "account avatar",
    );
    await until(
      () =>
        js(
          'fetch("/studio/motion-api/account/summary").then(r=>r.json()).then(a=>a.user.name==="Blue")',
        ),
      "account label",
    );
    check(!(await read(rich)), "foreign text");
    check((await js(field(media) + ".value", original)) === "Unsent orchid", "old account draft");
  });
  if (win !== original) original.destroy();
  await run("account", "workspace", async () => {
    check(sample, "workspace sample");
    state.assets = [{ ...sample, name: "Polar sky" }];
    await page(studio + "assets");
    await until(() => js('document.body.innerText.includes("Polar sky")'), "north gallery");
    await shot("north");
    state.assets = [{ ...sample, name: "Coral beach", id: "coral" }];
    state.workspace = "South";
    await page(studio + "assets");
    check(
      await js(
        'fetch("/studio/motion-api/account/summary").then(r=>r.json()).then(a=>a.activeWorkspace.id==="South")',
      ),
      "workspace id",
    );
    await until(() => js('document.body.innerText.includes("Coral beach")'), "south gallery");
    check(
      !(await js(
        'document.body.innerText.includes("Polar sky")||document.body.innerText.includes("Sunset")||document.body.innerText.includes("Orbit")',
      )),
      "foreign gallery",
    );
  });
}
async function risk(row, index) {
  const { login, activity, draft, windows } = row;
  const dirty = draft === "unsent";
  const partition = "pair-" + index;
  const group = [];
  state.expired = false;
  state.user = "Amber";
  state.jobs = [];
  try {
    for (let n = 0; n < Number(windows); n++) {
      win = windowFor(partition);
      group.push(win);
      if (n === 0) await configure();
      else await page(studio + "create/text-to-video", media);
    }
    const primary = group[0];
    win = primary;
    win.focus();
    win.webContents.focus();
    if (activity === "download" || activity === "jobs")
      await page(studio + "create/text-to-image", media);
    const sel = activity === "download" || activity === "jobs" ? media : rich;
    if (activity === "jobs") {
      state.finish = false;
      const before = state.counts.image;
      await type(media, "Cloud");
      await js('document.querySelector("button.om-creation-submit-button").click()');
      await until(() => visible(".om-gen-card[data-state=running]"), "job visibility");
      check(state.counts.image === before + 1, "job count");
      await js(field(media) + ".focus();" + field(media) + ".select()");
      win.webContents.delete();
      await until(async () => (await read(sel)) === "", "empty prompt");
    }
    if (login === "switched") {
      state.user = "Blue";
      await page(studio, rich);
      await until(
        () =>
          js(
            '[...document.querySelectorAll(".om-avatar")].some(el=>el.innerText.trim()==="B" && el.getBoundingClientRect().width>0)',
          ),
        "account avatar",
      );
      await until(
        () =>
          js(
            'fetch("/studio/motion-api/account/summary").then(r=>r.json()).then(a=>a.user.name==="Blue")',
          ),
        "switched identity",
      );
      await shot("blue");
      await page(sel === media ? studio + "create/text-to-image" : studio, sel);
    }
    if (dirty) await type(sel, "Unsent " + index);
    if (login === "expired" || login === "reauth") {
      state.expired = true;
      check(
        (await js('fetch("/studio/motion-api/account/summary").then(r=>r.status)')) === 401,
        "account expiry",
      );
      if (login === "reauth") {
        state.expired = false;
        resumeExpiredStudio(win.webContents);
        check(
          (await js('fetch("/studio/motion-api/account/summary").then(r=>r.status)')) === 200,
          "account restored",
        );
      }
    }
    if (activity === "download") {
      const output = join(PROFILE, "pair-" + index + ".png");
      const downloads = attachDownloads(win, [], runtime);
      win.webContents.session.once("will-download", (e, item) => {
        if (!e.defaultPrevented) item.setSavePath(output);
      });
      const link = 'a[download][href*="/assets/picture/"]';
      await until(() => js("!!" + field(link)), "download link");
      await js(field(link) + ".click()");
      await until(
        () => fs.existsSync(output) && downloads.directCount === 0,
        "download completion",
      );
      check(fs.readFileSync(output).equals(png), "download bytes");
    }
    check(group.length === BrowserWindow.getAllWindows().length, "window count");
    for (const sibling of group.slice(1)) {
      check((await js(field(media) + ".value", sibling)) === "", "sibling text");
      check(!(await hasUnsent(sibling.webContents)), "sibling dirty");
    }
    const raw = await win.webContents.executeJavaScriptInIsolatedWorld(999, [
      { code: "window.hasUnsent?.()" },
    ]);
    check(raw === dirty && (await hasUnsent(win.webContents)) === dirty, "draft classification");
    if (activity === "update") {
      let committed = false;
      const approved = await prepareRestart(
        runtime,
        win,
        async () => () => {},
        () => {
          committed = true;
        },
      );
      check(approved === !dirty && committed === !dirty, "restart permission");
    } else if (activity === "quit" && dirty) {
      const before = prompts;
      win.close();
      await until(
        () => prompts === before + 1 && runtime.getState().quit.phase === "Idle",
        "cancel dirty close",
      );
      check(!win.isDestroyed(), "editor closed");
    } else if (activity === "switch" || activity === "quit") {
      const before = prompts;
      const decision = await confirmLeave(win);
      check(decision === (dirty ? "cancel" : "allow"), "leave decision");
      check(prompts - before === Number(dirty), "prompt count");
    }
    check((await read(sel)) === (dirty ? "Unsent " + index : ""), "text preservation");
    await shot("checked");
  } finally {
    for (const other of group.slice(1)) other.destroy();
    state.expired = false;
  }
}
async function main() {
  await listening;
  await start(port);
  runtime = bootstrapDesktopShell(PROFILE);
  nativeTheme.themeSource = THEME;
  win = windowFor(process.env.PHASE ? "persist:blue" : "persist:studio");
  if (process.env.PHASE) {
    state.expired = false;
    state.user = "Blue";
    state.workspace = "South";
    const update = process.env.PHASE === "updated";
    await run(update ? "update" : "quit", process.env.PHASE, async () => {
      await page(studio, rich);
      check(await js('localStorage.getItem("studio-resume")==="South"'), "profile continuity");
      await type(rich, "After restart");
      check(await hasUnsent(win.webContents), "reopened editor");
    });
    win.webContents.session.flushStorageData();
    win.destroy();
    if (runtime.shutdown() !== "complete") failed = true;
    app.exit(failed ? 1 : 0);
    return;
  }
  await run("login", "open", async () => {
    await win.loadURL(studio).catch(() => {});
    await until(
      () => js('location.protocol==="data:" && !!document.querySelector("main a")'),
      "sign in screen",
    );
    await shot("expired");
    await js('document.querySelector("main a").click()');
    await until(() => logins === 1, "login handoff");
    await until(() => !win.webContents.isLoadingMainFrame(), "navigation settled");
    state.expired = false;
    await wait(250);
    resumeExpiredStudio(win.webContents);
    await until(() => visible(rich), "login resume");
  });
  state.expired = false;
  await run("project", "home", configure);
  await run("project", "draft", async () => {
    await type(rich, "Orchid");
    check(await hasUnsent(win.webContents), "missed rich draft");
    check((await confirmLeave(win)) === "cancel" && prompts === 1, "missing consent");
    check((await read(rich)) === "Orchid", "draft lost");
  });
  await run("project", "new", createProject);
  await run("project", "second", second);
  for (const kind of ["image", "video"])
    await run("generate", kind, async () => {
      state.finish = false;
      await page(studio + "create/text-to-" + kind, media);
      await type(media, "Sunset " + kind);
      await shot("prompt");
      check(await hasUnsent(win.webContents), "missed media draft");
      const submit = "button.om-creation-submit-button";
      check(
        (await visible(submit)) && (await js("!" + field(submit) + ".disabled")),
        "generate button",
      );
      await js(field(submit) + ".click()");
      await until(() => state.counts[kind] === 1, "submit count");
      await wait(850);
      await until(() => visible(".om-gen-card[data-state=running]"), "running card");
      await shot("running");
      await until(() => state.jobs.at(-1).progress === 55, "no progress");
      state.finish = true;
      await until(() => state.jobs.at(-1).state === "completed", "no completion");
      await wait(650);
      await until(
        () =>
          js(
            'document.body.innerText.includes("' +
              (kind === "image" ? "Sunset" : "Orbit") +
              '") && !document.querySelector(".om-gen-card-pending")',
          ),
        "completed card",
      );
      check(state.counts[kind] === 1, "duplicate submit");
    });
  await run("download", "gallery", async () => {
    await page(studio + "assets");
    await until(
      () =>
        js(
          'document.body.innerText.includes("Orbit") && document.body.innerText.includes("Sunset")',
        ),
      "gallery assets",
    );
  });
  await run("generate", "totals", async () =>
    check(state.counts.image === 1 && state.counts.video === 1, "late duplicate submit"),
  );
  await transfers();
  await recovery();
  const generated = state.assets.slice();
  await identity();
  check(routes.length === 18, "route count");
  for (const url of routes)
    await run("generate", url.slice(studio.length).replace("/", "-"), async () => {
      await page(url);
      check(
        win.webContents.getURL().split("?")[0] === url.replace("/design/", "/create/"),
        "unexpected redirect",
      );
      check(await visible(media), "media selector");
    });
  await run("update", "prepare", async () => {
    await page(studio, rich);
    await js('localStorage.setItem("studio-resume","South")');
    let committed = false;
    check(
      (await prepareRestart(
        runtime,
        win,
        async () => () => {},
        () => {
          committed = true;
        },
      )) && committed,
      "update consent",
    );
  });
  win.destroy();
  state.assets = generated;
  for (const [index, row] of matrix.entries()) {
    if (index % 4 !== Number(process.env.SHARD ?? 0)) continue;
    await run("project", "pair-" + index, () => risk(row, index), row);
    if (!win.isDestroyed()) win.destroy();
  }
  if (runtime.shutdown() !== "complete") failed = true;
  app.exit(failed ? 1 : 0);
}
app
  .whenReady()
  .then(main)
  .catch(() => app.exit(2));
