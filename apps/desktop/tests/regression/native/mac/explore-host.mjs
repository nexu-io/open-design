// Run only via the hosted Mac driver. No remote text, URLs, errors or page
// source leave the isolated renderer. Only a rendered image crop is retained.
import { app, BrowserWindow, screen } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { clicks, guestRead, validFooter } from "./explore.mjs";

const { OD_DIST, OD_ROLE: role, OD_JOURNAL, OD_SHOT, OD_HOSTED } = process.env;
if (process.platform !== "darwin" || OD_HOSTED !== "github-hosted" || !Object.hasOwn(clicks, role))
  app.exit(2);
const load = (name) => import(pathToFileURL(join(OD_DIST, name + ".js")));
const observe = (...args) =>
  promisify(execFile)("./observer", [String(process.pid), ...args], { timeout: 4500 });
let stage = "loading installed Studio modules";
const mark = (value) => writeFileSync(OD_JOURNAL, value);
const finish = (value) => {
  mark(value);
  app.exit(0);
};
process.on("uncaughtException", () => app.exit(2));
process.on("unhandledRejection", () => app.exit(2));
app
  .whenReady()
  .then(exercise)
  .then(finish, () => finish(stage));

async function exercise() {
  const { trackEdits } = await load("unsent");
  const { studio, attachStudio, installStudioPermissions } = await load("studio");
  const { attachContextMenu } = await load("context-menu");
  const area = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    x: area.x + Math.min(205, Math.max(0, area.width - 1290)),
    y: area.y + Math.min(70, Math.max(0, area.height - 850)),
    width: Math.min(area.width, 1290),
    height: Math.min(area.height, 850),
    webPreferences: { partition: "explore", sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const view = win.webContents;
  const js = (code) => view.executeJavaScript(code);
  view.session.webRequest.onBeforeRequest((req, respond) => respond({ cancel: !guestRead(req) }));
  view.session.on("will-download", (e) => e.preventDefault());
  trackEdits(view);
  installStudioPermissions(view);
  view.on("will-navigate", (e) => e.preventDefault());
  attachStudio(win, false, () => {});
  view.setWindowOpenHandler(() => ({ action: "deny" }));
  attachContextMenu(win, false, []);
  let armed = false,
    crashed = false,
    imageMenu = false;
  view.on("render-process-gone", (_, info) => {
    if (armed && info.reason === "crashed") crashed = true;
    else finish("renderer unavailable outside right-click");
  });
  view.on("context-menu", (_, params) => {
    imageMenu = params.mediaType === "image" && params.hasImageContents;
  });
  stage = "guest Studio unavailable";
  mark(stage);
  await win.loadURL(studio);
  await delay(1800);
  stage = "guest Explore button unavailable";
  if (
    !(await js(`Boolean([...document.querySelectorAll("button")].find(b =>
    b.getAttribute("aria-label")==="Explore inspiration" || b.innerText==="Explore inspiration")
    ?.dispatchEvent(new MouseEvent("click",{bubbles:true})))`))
  )
    return stage;
  await delay(3100);
  stage = "Explore footer or visible image unavailable";
  mark(stage);
  // Do layout reads before AX, never between AX activation and mouse-down.
  const layout = await js(`(()=>{
    const footer=document.querySelector("footer.om-capability-index");
    if (!footer) return null;
    const style=getComputedStyle(footer), rect=footer.getBoundingClientRect();
    const point = (x,y) => {
      const el=document.elementFromPoint(x,y);
      if (el instanceof HTMLImageElement && el.naturalWidth > 0 && el.clientWidth >= 100 && el.clientHeight >= 80)
        return {x,y};
    };
    let hit=point(345,425);
    for(let y=150; !hit && y<innerHeight-45; y+=40)
      for(let x=150; !hit && x<innerWidth-45; x+=40) hit=point(x,y);
    return {container:style.containerType, visibility:style.contentVisibility,
      offscreen:rect.top>=innerHeight && rect.width>0, hit};
  })()`);
  if (!validFooter(layout, role) || !layout.hit) return stage;
  const { x, y } = layout.hit;
  const bounds = win.getContentBounds();
  if (![x, y].every(Number.isInteger) || x < 40 || y < 40 || x >= bounds.width || y >= bounds.height)
    return stage;
  app.focus({ steal: true });
  win.focus();
  await delay(500);
  stage = "AXManualAccessibility unavailable";
  mark(stage);
  await observe("manualAX");
  await delay(2600);
  if (!app.isAccessibilitySupportEnabled()) return stage;
  for (let i = 0; i < clicks[role]; i++) {
    stage = "foreground right-click or image menu unavailable";
    mark(stage);
    imageMenu = false;
    armed = true;
    await observe("right", String(bounds.x + x), String(bounds.y + y));
    await delay(650);
    if (crashed) return "crashed";
    // Mini saw recovery before any menu. Give the main WebContents crash
    // event time to arrive. A missing menu or preview PID change alone is not evidence.
    if (!imageMenu) {
      await delay(850);
      if (crashed) return "crashed";
      if (!imageMenu) return stage;
    }
    try {
      await observe("find", "AXMenuItem", "Copy Image");
      await observe("key", "53", "none");
    } catch {
      return crashed ? "crashed" : stage;
    }
    await delay(850);
    if (crashed) return "crashed";
    armed = false;
    if (view.isCrashed() || !win.isFocused() || !app.isAccessibilitySupportEnabled()) return stage;
  }
  if (OD_SHOT) {
    stage = "guest screenshot unavailable";
    const crop = await view.capturePage({ x: x - 40, y: y - 40, width: 80, height: 80 });
    if (crop.isEmpty()) return stage;
    writeFileSync(OD_SHOT, crop.toPNG());
  }
  return "ok";
}
