import { app, BrowserWindow, dialog, shell, nativeTheme } from "electron";
import { join, resolve } from "node:path";
import fs from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { attachStudio, studio, resumeExpiredStudio } from "../../../dist/studio.js";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { guardClose, confirmLeave } from "../../../dist/close.js";
import { hasUnsent } from "../../../dist/unsent.js";
import { JOB_REPORT_DOCUMENTS } from "@open-design/bridge-contract";
import { state, start } from "./fixture.mjs";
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
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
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
    profile.protocol.handle("https", async (r) => {
      const u = new URL(r.url);
      if (u.origin !== new URL(studio).origin) return Response.error();
      if (state.offline) return Response.error();
      if (state.expired && u.href === studio) return new Response("Expired", { status: 401 });
      const headers = Object.fromEntries(r.headers);
      delete headers.host;
      return fetch("http://127.0.0.1:" + (port + 2) + u.pathname + u.search, {
        method: r.method,
        headers,
        redirect: "manual",
        body: r.body ? await r.arrayBuffer() : undefined,
      });
    });
    profile.protocol.handle("http", () => Response.error());
  }
  guardClose(win, runtime, () => win.destroy());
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
  await win.webContents.insertText(value);
  await wait(220);
  check((await read(sel)) === value, "editor value");
}
const read = (sel) => js("(" + field(sel) + ".value??" + field(sel) + ".innerText).trim()");
let steps, id;
async function shot(name, target = win) {
  await wait(180);
  const file = id + "-" + name + ".png";
  const bitmap = await target.webContents.capturePage();
  check(!bitmap.isEmpty(), "empty capture");
  fs.writeFileSync(join(root, file), bitmap.toPNG());
  steps.push({ name, status: "pass", shot: prefix + "/" + file });
}
async function run(flow, key, fn, axes = {}) {
  const begin = Date.now();
  id = key;
  steps = [];
  function record(status, reason) {
    const row = {
      v: 1,
      id: "studio." + prefix + "." + key,
      suite: "journey",
      flow,
      axes: {
        locale: LOCALE,
        theme: THEME,
        webCommit: WEB_SHA,
        backend: "local",
        login: "simulated",
        ...axes,
      },
      status,
      evidence: "electron",
      platform: process.platform + "-" + process.arch,
      commit: CLIENT_SHA,
      ms: Date.now() - begin,
      attempt: 1,
      steps,
      reason,
    };
    fs.appendFileSync(join(OUTPUT, "results.jsonl"), JSON.stringify(row) + "\n");
    console.log(key, status, reason || "");
  }
  const timer = setTimeout(() => {
    record("fail", "timeout");
    app.exit(1);
  }, 30000);
  try {
    await fn();
    await shot("result");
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
async function main() {
  await start(port);
  runtime = bootstrapDesktopShell(PROFILE);
  nativeTheme.themeSource = THEME;
  win = windowFor("persist:studio");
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
  await until(() => !win.webContents.isLoadingMainFrame(), "navigation settled");
  state.expired = false;
  await run("project", "home", configure);
  await run("project", "draft", async () => {
    await type(rich, "Orchid");
    check(await hasUnsent(win.webContents), "missed rich draft");
    check((await confirmLeave(win)) === "cancel" && prompts === 1, "missing consent");
    check((await read(rich)) === "Orchid", "draft lost");
  });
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
  runtime.appScope.dispose();
  app.exit(failed ? 1 : 0);
}
app
  .whenReady()
  .then(main)
  .catch(() => app.exit(2));
