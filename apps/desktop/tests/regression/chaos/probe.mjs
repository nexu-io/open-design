import { snapshot } from "./children.mjs";
import { app,dialog } from "electron";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";

const native = process.platform==="darwin" ? createRequire(import.meta.url)("./sheet.node") : null;
export async function probe(runtime, editors, mode) {
  const start = performance.now();
  const state = (event, extra={}) => appendFileSync(process.env.PROBE_LOG,JSON.stringify({
    ms:Math.round(performance.now()-start),event,phase:runtime.getState().quit.phase,
    windows:editors.map(w=>({enabled:w.isEnabled(),visible:w.isVisible(),focused:w.isFocused(),
      sheets:native?.sheets(w.getNativeWindowHandle())??null})), ...extra
  })+"\n");
  editors.forEach((w,i)=>{
    if (mode!=="hidden" || i) w.show();
    for(const ev of ["sheet-begin","sheet-end","show","hide","focus","blur"])
      w.on(ev,()=>state(i+"-"+ev));
    const enable=w.setEnabled.bind(w);
    w.setEnabled=x=>{if(mode==="dedup" && !x && !w.isEnabled()) { state(i+"-already-disabled"); return; } enable(x);state(i+"-enable-"+x)};
  });
  await sleep(250);
  const dispatch=runtime.dispatch.bind(runtime);
  runtime.dispatch=input=>{ const result=dispatch(input);state(input.type);return result; };
  let calls=0,choice;
  runtime.shellStore.checkpointWal=()=>{calls++;state("ENOSPC");throw Object.assign(Error("disk full"),{code:"ENOSPC"})};
  dialog.showMessageBoxSync=(w,options)=>{
    state("dialog",{buttons:options.buttons.length});
    if(mode==="native") { native.arm(); choice=globalThis.realBox(w,options); }
    else choice=0;
    state("choice",{choice});
    return choice;
  };
  state("before");
  app.quit();app.quit();
  for(let i=0;i<500 && choice===undefined;i++) await sleep(20);
  state("immediate");
  await sleep(7000);
  state("7s");
  const ok=editors.every(w=>w.isEnabled() && !native?.sheets(w.getNativeWindowHandle()));
  let typed=true;
  for(const [i,w] of editors.entries()) {
    w.show();w.focus();const v=w.webContents;v.focus();await sleep(250);
    await v.executeJavaScript("document.querySelector('textarea').focus()");
    const key=i?"b":"a";
    for(const type of ["mouseDown","mouseUp"]) v.sendInputEvent({type,x:20,y:18,button:"left",clickCount:1});
    v.sendInputEvent({type:"char",keyCode:key});
    await sleep(300);
    const value=await v.executeJavaScript("document.querySelector('textarea').value");
    state("typed-"+i,{matches:value===key});
    typed &&= value===key && w.isEnabled() && w.isFocused();
  }
  state("end",{ok,typed,calls,choice});
  assert.ok(ok && typed && calls===1 && choice===0);
  snapshot(app,process.env.OD_SMOKE_ROOT);
  console.log("PASS quota");app.exit(0);
}
