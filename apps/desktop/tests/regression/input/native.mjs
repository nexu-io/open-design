import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage } from "electron";
import { once, EventEmitter } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { attachLinks } from "../../../dist/deep-links.js";
import { verifyLogin } from "../../../dist/login.js";
import { recoveryPage } from "../../../dist/studio.js";
import { attachContextMenu } from "../../../dist/context-menu.js";
import { attachWindowChrome } from "../../../dist/window-chrome.js";
import { scheme, open } from "./local.mjs";

export function startup() {
  const bind = attachLinks(false, scheme);
  const send = () => app.emit("open-url", { preventDefault() {} }, open);
  send();
  let focused = 0;
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isEnabled: () => true, isMinimized: () => false, show() {},
    focus: () => focused++, webContents: new EventEmitter(),
  });
  bind({ getState: () => ({ session: { phase: "SignedOut" }, boot: {}, quit: { phase: "Idle" } }) }, win, () => true);
  send();
  win.emit("ready-to-show");
  for (let i = 0; i < 1000; i++) send();
  win.emit("closed");
  if (focused !== 1) return "activation did not coalesce";
}

// Isolated loopback fixture. No account, browser profile or external request.
export async function login({ variant }) {
  const browser = new BrowserWindow({ show: false });
  let exchanges = 0;
  const fixture = profile => {
    profile.fetch = async () => {
      exchanges++;
      return new Response(null, { status: 410 });
    };
  };
  app.on("session-created", fixture);
  try {
    const controller = new AbortController();
    const started = Promise.withResolvers();
    const result = verifyLogin("https://fixture.invalid/", async raw => {
      const start = new URL(raw);
      const local = new URL(start.searchParams.get("redirect_uri"));
      local.searchParams.set("state", start.searchParams.get("state"));
      local.searchParams.set("code", "fixture");
      started.resolve(local.href);
    }, controller.signal).then(() => true, () => false);
    const local = await started.promise;
    if (variant === "expired") controller.abort();
    else await browser.loadURL(local);
    if (await result) return "unexpected identity accepted";
    const reopened = await browser.loadURL(local).then(() => true, () => false);
    if (reopened || exchanges !== (variant === "expired" ? 0 : 1)) return "callback reused";
  } finally { app.off("session-created", fixture); browser.destroy(); }
}

export async function layout({ variant }) {
  const win = new BrowserWindow({ show: false, width: variant === "tiny" ? 240 : 760, height: 360,
    webPreferences: { minimumFontSize: variant === "font" ? 36 : 0 } });
  try {
    attachWindowChrome(win, process.platform);
    await win.loadURL(recoveryPage(false, true));
    const view = win.webContents;
    if (variant === "zoom") view.setZoomFactor(2);
    if (variant === "rtl") await view.executeJavaScript('document.documentElement.dir="rtl"');
    if (variant === "long") await view.executeJavaScript('document.querySelector("b").textContent="项目".repeat(2000);true');
    const hit = await view.executeJavaScript(`(() => {
      const a=document.querySelector("a");
      a.focus(); a.scrollIntoView({block:"center",inline:"center"});
      const r=a.getBoundingClientRect();
      return document.activeElement===a && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===a;
    })()`);
    if (!hit) return "primary action not focusable or reachable";
  } finally { win.destroy(); }
}

export async function picture({ variant }) {
  const width = variant === "large" ? 4096 : 32;
  const gif = Buffer.from("47494638396101000100800000000000ffffff21f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b", "hex");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="32"><rect width="16" height="32" fill="red"/></svg>';
  const server = createServer((req, res) => {
    if (req.url === "/image") {
      res.setHeader("Content-Type", variant === "animated" ? "image/gif" : "image/svg+xml");
      res.end(variant === "animated" ? gif : svg);
    } else res.end("<body style='margin:0'><img width=100 height=100 src=/image><a href='/link'>Copy</a>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const win = new BrowserWindow({ show: false });
  const view = win.webContents;
  const popup = Menu.prototype.popup, write = clipboard.writeText, show = dialog.showErrorBox;
  try {
    let menu;
    Menu.prototype.popup = function () { menu = this.items; };
    attachContextMenu(win, false, []);
    await win.loadURL(variant === "cross-origin"
      ? "data:text/html," + encodeURIComponent('<body style="margin:0"><img width=100 height=100 src="' + url + '/image">')
      : url);
    view.focus();
    const busy = variant === "busy";
    const point = await view.executeJavaScript('(() => {const r=document.querySelector("' + (busy ? "a" : "img") + '").getBoundingClientRect();return {x: Math.round(r.left+5),y: Math.round(r.top+5)}})()');
    const ready = once(view, "context-menu", { signal: AbortSignal.timeout(3000) });
    for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, button: "right", clickCount: 1, ...point });
    await ready;
    const item = menu?.find(i => i.label === (busy ? "Copy Link" : "Copy Image"));
    if (!item?.enabled) return "copy action missing";
    if (busy) {
      let notices = 0;
      clipboard.writeText = async () => { throw Error("busy"); };
      dialog.showErrorBox = () => notices++;
      item.click();
      await delay(50);
      if (notices !== 1) return "copy failure not reported";
      return;
    }
    clipboard.clear();
    item.click();
    for (let i = 0; i < 60 && !await clipboard.has("image/png"); i++) await delay(25);
    if (!await clipboard.has("image/png")) return "no PNG copied";
    const entry = (await clipboard.read()).find(i => i.types.includes("image/png"));
    const blob = await entry.getType("image/png");
    const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
    if (image.getSize().width !== (variant === "animated" ? 1 : width)) return "wrong image dimensions";
    if (variant === "transparent" && image.toBitmap().at(-1) !== 0) return "alpha lost";
  } finally {
    Menu.prototype.popup = popup;
    clipboard.writeText = write;
    dialog.showErrorBox = show;
    win.destroy();
    server.closeAllConnections();
    server.close();
  }
}
