// Same stock runtime + installed dist boundary as journey/mac/editor.mjs.
// No browser authentication. Intercept HTTPS in memory before the first guest navigation.
import { app, BrowserWindow, Menu, screen, nativeImage } from "electron";
import { appendFileSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const {OD_DIST,OD_JOURNAL,OD_SHOTS,OD_PHASE:phase}=process.env;
const load=name=>import(pathToFileURL(join(OD_DIST,name+".js")));
const journal=row=>appendFileSync(OD_JOURNAL,JSON.stringify(row)+"\n");
const shot=name=>join(OD_SHOTS,name+".png");
const art='<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120"><rect width="260" height="120" fill="#cef"/><circle cx="185" cy="44" r="28" fill="orange"/><path d="M0 110L70 32L160 120H0" fill="#276"/></svg>';
const page='<!doctype html><meta charset="utf-8"><style>body{margin:42px;font:20px system-ui;color:#18413a}textarea,img,a{display:block;margin:18px 0}footer{margin-top:3000px;content-visibility:auto}</style><h1>Explore</h1><textarea>Blue landscape</textarea><img alt="Landscape" src="/landscape.svg"><a href="https://example.org/">Reference</a><footer class="om-capability-index">More</footer>';
app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND");
app.on("session-created",profile=>{
  profile.protocol.handle("http",()=>Response.error());
  profile.protocol.handle("https",request=>{
    const url=new URL(request.url);
    if(url.origin!=="https://open-design.ai") return Response.error();
    const image=url.pathname==="/landscape.svg";
    return new Response(image?art:page,{headers:{"Content-Type":image?"image/svg+xml":"text/html; charset=utf-8"}});
  });
});
const dir=join(process.cwd(),phase);
app.setPath("userData",dir);
app.once("ready",()=>{
  app.setPath("downloads",dir);
  app.setAccessibilitySupportEnabled(true);
});
process.on("uncaughtException",error=>fatal(error));
process.on("unhandledRejection",error=>fatal(error));
const line=e=>e?.stack?.match(/host\.mjs:(\d+)/)?.[1]??"unknown";
function fatal(error) {
  journal({debug:line(error),kind:error?.code??error?.name});
  app.exit(1);
}
await load("electron");
await app.whenReady();
let win;
async function wait(test,timeout=6000) {
  const end=Date.now()+timeout;
  do {
    if(await test()) return;
    await delay(120);
  } while(Date.now()<end);
  throw Error("deadline");
}
await wait(()=>!!(win=BrowserWindow.getAllWindows()[0]),15000);
const view=win.webContents;
const js=code=>view.executeJavaScript(code);
await wait(()=>view.getURL().startsWith("https://")&&!view.isLoading()&&js("document.querySelector('img')?.naturalWidth===260"),15000);
app.focus({steal:true});
win.focus();
view.focus();
await delay(600);
class Blocked extends Error {}
function observe(...args) {
  const result=spawnSync("./observer",[String(process.pid),...args],{encoding:"utf8",timeout:3500});
  if(result.status===77) throw new Blocked("Runner lacks Accessibility permission");
  if(result.status===78) throw new Blocked("Dock tile or screen capture is unavailable");
  if(result.status===1) return false;
  assert.equal(result.status,0);
  return result.stdout.trim()||true;
}
const frames=()=>JSON.parse(observe("windows"));
const key=(code,modifier="none")=>observe("key",String(code),modifier);
async function capture(name) {
  await delay(250);
  const image=await view.capturePage();
  assert(!image.isEmpty()&&image.toPNG().length>1024);
  writeFileSync(shot(name),image.toPNG());
}
async function step(name,fn) {
  const start=Date.now();
  journal({name,start});
  const timer=setTimeout(()=>app.exit(2),22000);
  try {
    const detail=await fn();
    if(!existsSync(shot(name))) await capture(name);
    journal({name,status:"pass",ms:Date.now()-start,detail});
    return true;
  } catch(error) {
    const blocked=error instanceof Blocked;
    journal({name,status:blocked?"blocked":"fail",reason:blocked?error.message:"Check failed at host.mjs line "+line(error),ms:Date.now()-start});
    return false;
  } finally {clearTimeout(timer);}
}
async function context(selector) {
  const point=await js("(()=>{const r=document.querySelector('"+selector+"').getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+15)}})()");
  let shown=false;
  view.once("context-menu",()=>shown=true);
  for(const type of ["mouseDown","mouseUp"]) view.sendInputEvent({type,button:"right",...point,clickCount:1});
  await wait(()=>shown);
  await delay(350);
  assert(!view.isCrashed());
}
if(phase==="windows") {
  win.setBounds({x:40,y:65,width:740,height:495});
  await delay(700);
  const original=frames()[0];
  await step("minimize",async()=>{
    assert(original);
    win.minimize();
    await wait(()=>win.isMinimized()&&!frames().length);
    win.restore();
    await wait(()=>!win.isMinimized()&&frames().length===1);
    return "WindowServer hidden then restored";
  });
  await step("maximize",async()=>{
    win.maximize();
    await wait(()=>win.isMaximized()&&frames()[0]?.Width>original.Width);
    await capture("maximize");
    win.unmaximize();
    await wait(()=>!win.isMaximized());
  });
  await step("fullscreen",async()=>{
    const bounds=screen.getPrimaryDisplay().bounds;
    win.setFullScreen(true);
    await wait(()=>win.isFullScreen()&&frames().some(f=>f.Width===bounds.width&&f.Height===bounds.height));
    await delay(700);
    await capture("fullscreen");
    win.setFullScreen(false);
    await wait(()=>!win.isFullScreen()&&frames()[0]?.Width===original.Width);
    return "WindowServer display-sized Space and return";
  });
  await step("restore",async()=>{
    await delay(900);
    const state=JSON.parse(readFileSync(join(dir,"unified-v1/window-state.json"))).data;
    assert.equal(state.fullscreen,false);
    assert.equal(state.bounds.width,original.Width);
    assert.equal(state.bounds.height,original.Height);
    assert.equal(frames()[0].X,state.bounds.x);
    return "On-disk normal bounds match WindowServer after leaving Space";
  });
}
if(phase==="controls") {
  await step("tree",async()=>assert(observe("find","AXWebArea","")&&observe("find","AXTextArea","")));
  await step("language",async()=>{
    const zh=execFileSync("defaults",["read","-g","AppleLanguages"],{encoding:"utf8"}).split('"')[1]?.startsWith("zh")??false;
    assert(observe("find","AXMenuBarItem",zh?"文件":"File"));
  });
  await step("menu",async()=>assert(observe("find","AXMenuItem","Close Window")));
  await step("shortcut",async()=>{
    const zoom=view.getZoomLevel();
    key(24,"cmd");
    await wait(()=>view.getZoomLevel()>zoom);
    await capture("shortcut");
    key(29,"cmd");
    await wait(()=>view.getZoomLevel()===zoom);
  });
  await step("about",async()=>{
    const count=frames().length;
    assert(observe("press","AXMenuItem","About OpenDesign"));
    await wait(()=>frames().length>count);
    key(13,"cmd");
    await wait(()=>frames().length===count);
  });
  await step("copyText",async()=>{
    await js("document.querySelector('textarea').select()");
    view.copy();
    await wait(()=>execFileSync("pbpaste",{encoding:"utf8"})==="Blue landscape");
    return "NSPasteboard text matches selection";
  });
  await step("copyImage",async()=>{
    const [x,y]=await js("(()=>{const r=document.querySelector('img').getBoundingClientRect();return [Math.round(r.x+12),Math.round(r.y+12)]})()");
    view.copyImageAt(x,y);
    await wait(()=>observe("image")==="260 120");
    return "NSPasteboard image dimensions 260 x 120";
  });
  for(const [name,selector,label] of [["text","textarea","Select All"],["link","a","Copy Link"],["image","img","Copy Image"]]) {
    await step(name,async()=>{
      observe("find","AXWindow","");
      try {
        await context(selector);
        assert(observe("find","AXMenuItem",label));
      } finally {key(53);}
    });
  }
}
if(/^(before|after)/.test(phase)) {
  const ok=await step(phase,async()=>{
    assert(app.isAccessibilitySupportEnabled());
    const css=await js("getComputedStyle(document.querySelector('footer')).contentVisibility");
    assert.equal(css,phase.startsWith("before")?"auto":"visible");
    await capture(phase);
    await context("img");
    assert(frames().length>0);
    return "Accessibility enabled, footer "+css+", image right-click survived";
  });
  if(ok) await step(phase+"save",async()=>{
    assert(observe("press","AXMenuItem","Save Image As…"));
    await wait(()=>observe("find","AXSheet",""));
    key(36);
    await wait(()=>existsSync(join(dir,"landscape.svg")));
    assert.equal(readFileSync(join(dir,"landscape.svg"),"utf8"),art);
    assert.equal(await js("document.querySelector('textarea').value"),"Blue landscape");
    return "Save sheet and exact SVG bytes";
  });
}
if(phase==="crash") await step("crash",async()=>{
  view.forcefullyCrashRenderer();
  await wait(()=>view.getURL().startsWith("data:")&&!view.isLoading());
  await js("document.querySelector('a').click()");
  await wait(()=>view.getURL().startsWith("https:")&&!view.isLoading()&&js("!!document.querySelector('textarea')"));
  await js("document.querySelector('textarea').focus()");
  await view.insertText("Recovered ");
  assert.match(await js("document.querySelector('textarea').value"),/Recovered/);
  assert(frames().length);
  return "Renderer terminated, retried and accepted text";
});
if(phase==="close"||phase==="quit") {
  await step(phase,async()=>{
    await capture(phase);
    if(phase==="quit") app.quit(); else win.close();
    await wait(()=>!frames().length);
    await delay(2000);
    assert.equal(phase,"close");
    assert.equal(BrowserWindow.getAllWindows().length,0);
  });
  if(phase==="close") await step("reopen",async()=>{
    assert(observe("reopen"));
    await wait(()=>frames().length===1);
    win=BrowserWindow.getAllWindows()[0];
    const image=await win.webContents.capturePage();
    assert(!image.isEmpty());
    writeFileSync(shot("reopen"),image.toPNG());
  });
}
app.exit(0);
