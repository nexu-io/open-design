import { createServer } from "node:http";
import { observeDialogs } from "./quit-dialog.mjs";
import { app, BrowserWindow } from "electron";
import { once } from "node:events";
import assert from "node:assert/strict";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { attachStudio, studio } from "../dist/studio.js";
import { isStudioRecovery } from "../dist/studio-recovery.js";
const root = process.env.OD_SMOKE_ROOT, mode = process.argv.at(-1);
app.setPath("userData", root);
app.commandLine.appendSwitch("lang","en-US");
const timer=setTimeout(()=>{ console.log("TIMEOUT"); app.exit(5); },14000);
app.whenReady().then(async () => {
 const runtime=bootstrapDesktopShell(root);
 const win=new BrowserWindow({show:true}), v=win.webContents, p=v.session;
 const events=[];
 const record=(event,value='')=>{
  const step=[event,runtime.getState().quit.phase,value];
  events.push(step);
  console.log("STEP",JSON.stringify(step));
 };
 const recovered=Promise.withResolvers(), watched=Promise.withResolvers(), gate=Promise.withResolvers();
 const open=attachStudio(win,false,assert.fail);
 attachQuit(win,runtime,{directCount:0,children:new Set(),closing:false,disposeFeedback(){}});
 const server = createServer((_, res) => {
   res.writeHead(200, {"Content-Type":"text/html","Cache-Control":"no-store"});
   res.end('<textarea autofocus oninput="if(event.isTrusted) document.title=this.value"></textarea>');
 });
 server.listen(0, "127.0.0.1");
 await once(server, "listening");
 const local = "http://127.0.0.1:" + server.address().port + "/studio/";
 const source = studio + "editor/offline";
 p.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
   ({url}, done) => done({cancel: !url.startsWith(local)}));
 const load = v.loadURL.bind(v);
 v.loadURL = url => load(url.replace(studio, local));
 v.on("did-start-navigation",e=>{if(e.isMainFrame)record(e.url.startsWith('data:')?'start-recovery':'start-editor',[v.getURL()===e.url,v.isLoadingMainFrame()]);});
 v.on("did-fail-load",(_,code,reason,url,main)=>{if(main)record("failure",code);});
 v.on("did-navigate",(_,url)=>{
  const trusted=isStudioRecovery(v,url);
  record(trusted?'recovery':'editor',[v.getURL()===url,v.isLoadingMainFrame()]);
  if(trusted) recovered.resolve();
 });
 const execute=v.executeJavaScriptInIsolatedWorld.bind(v);
 v.executeJavaScriptInIsolatedWorld=(world,scripts,...args)=>{
  const action=scripts[0].code.match(/^window\.(watchLeave|editRevision|hasUnsent)/)?.[1];
  const result=execute(world,scripts,...args);
  if(action) {
   record(action);
   result.then(x=>{record(action+"-result",x); if(action==="watchLeave") watched.resolve();},
    e=>{record(action+"-reject",e.name); if(action==="watchLeave") watched.resolve();});
  }
  return result;
 };
 const { prompts, notices } = observeDialogs();
 const ready=once(v,'did-finish-load');
 open(source); await ready;
 if(v.isLoadingMainFrame()) await once(v,'did-stop-loading');
 assert.ok(await v.executeJavaScript('document.activeElement === document.querySelector("textarea")'));
 await v.insertText("draft");
 assert.equal(await v.executeJavaScript("document.title"),"draft");
 assert.equal(v.getURL(),local+"editor/offline");
 record("loaded",true);
 server.close();
 server.closeAllConnections();
 p.enableNetworkEmulation({offline:true});
 const flush=p.cookies.flushStore.bind(p.cookies);
 p.cookies.flushStore=async()=>{
  record("flush");
  gate.resolve();
  await flush();
  await recovered.promise;
  if(events.some(([e])=>e==="watchLeave")) await watched.promise;
  record("flushed");
 };
 app.once("quit",(_,code)=>{
  clearTimeout(timer); record("quit",[code,win.isDestroyed()]);
  const one=name=>events.filter(x=>x[0]===name).length===1;
  if(code===0 && win.isDestroyed() && runtime.getState().quit.phase==="Terminated" &&
     ["loaded","issue","watchLeave","watchLeave-reject","flush","flushed","recovery","failure"].every(one) &&
     events.some(([k,s])=>k==="recovery"&&s==="FlushDrafts") &&
     events.some(([k,s,x])=>k==="failure"&&[-102,-105,-106].includes(x)) &&
     prompts.length===1 && notices.length===0) console.log("PASS loaded recovery");
 });
 record("refresh",mode);
 const reload=()=>{record("reload");v.reload();};
 void gate.promise.then(reload);
 record("issue");app.quit();
}).catch(e=>{console.error(e);app.exit(4);});
