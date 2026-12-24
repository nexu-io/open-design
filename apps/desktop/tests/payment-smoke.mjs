// Run after build under Electron/Xvfb. Only the loopback fixture is reachable.
import { app, BrowserWindow, dialog, shell } from "electron";
import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { setInterval } from "node:timers/promises";
import { hasUnsent, trackEdits } from "../dist/unsent.js";
import { attachStudio, studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.on("window-all-closed", () => {});
const origin = new URL(studio).origin;
const handoff = studio + "auth/upgrade-handoff";
const pricing = origin + "/pricing";
const opened = [], notices = [];
let timing = { init: Date.now() };
const watchdog = setTimeout(() => {
  console.error("Smoke timed out", timing, { opened: opened.length });
  app.exit(1);
}, 15000);
watchdog.unref();
let logins = 0, redirects = 0, intercepted = 0;
shell.openExternal = async url => {
  timing.opened = Date.now();
  opened.push(url);
  if (url.endsWith("plan=max")) throw Error("fixture-private-error");
};
dialog.showErrorBox = (_, message) => notices.push(message);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: "billing-test", sandbox: true, contextIsolation: true } });
  const view = win.webContents;

  async function until(label, ready) {
    const end = Date.now() + 3000;
    if (ready()) return;
    for await (const _ of setInterval(10)) {
      if (ready()) return;
      if (Date.now() >= end) assert.fail(label + " timed out");
    }
  }
  const isolated = view.executeJavaScriptInIsolatedWorld.bind(view);
  view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
    const result = await isolated(world, scripts);
    if (scripts[0].code.includes("takeLinkClick")) {
      Object.assign(timing, { started: result?.started, taskEnd: result?.taskEnd, checked: Date.now() });
    }
    return result;
  };
  const server = createServer((req, res) => {
    if (req.url === "/studio/redirect") {
      redirects++;
      res.writeHead(302, { location: pricing + "?plan=pro" }).end();
      return;
    }
    res.setHeader("Content-Type", "text/html");
    if (req.url === "/studio/preview" || req.url === "/studio/sandbox") {
      res.setHeader("Referrer-Policy", req.url.endsWith("sandbox") ? "no-referrer" : "unsafe-url");
      res.end(`<button>Plans</button><script>
        onmessage = ({ data }) => {
          if (typeof data === "string") return setTimeout(() => window.open(data, "_blank"), 50);
          const openLink = () => window.open(data.url, "_blank");
          if (data.delay === null) openLink();
          else setTimeout(openLink, data.delay);
        };
      </script>`);
      return;
    }
    // Match the full referrer of same-origin Studio-to-pricing navigations.
    res.setHeader("Referrer-Policy", "unsafe-url").end(`<style>body{margin:0}button,a,iframe{display:block;width:180px;height:50px;border:0}</style>
      <button>View plans</button><a>Billing</a><iframe src="/studio/preview"></iframe>
      <iframe sandbox="allow-scripts allow-popups" src="/studio/sandbox"></iframe>
      <iframe srcdoc="<script>onmessage=({data})=>setTimeout(()=>window.open(data,'_blank'),50)</script>"></iframe><div style="height:50px">Ordinary area</div>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port + "/studio/";
  view.session.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] },
    ({ url }, done) => done({ cancel: !url.startsWith(local) }));
  // Stand in for the deployed source origin only. Keep the real preload,
  // renderer events, destination checks and navigation decisions.
  const register = view.session.registerPreloadScript.bind(view.session);
  view.session.registerPreloadScript = options => register({ ...options, matches: ["http://127.0.0.1/studio/*"] });
  const actualURL = view.getURL.bind(view);
  view.getURL = () => actualURL() === local ? studio : actualURL();
  const handle = view.setWindowOpenHandler.bind(view);
  const popups = [];
  view.setWindowOpenHandler = callback => handle(details => {
    const url = details.referrer.url.replace(new URL(local).origin, origin);
    timing.popup = Date.now();
    popups.push(url);
    return callback({ ...details, referrer: { ...details.referrer, url } });
  });
  trackEdits(view);
  attachStudio(win, false, () => { logins++; });
  view.on("will-redirect", event => {
    if (event.url === pricing + "?plan=pro") intercepted++;
  });
  await win.loadURL(local);
  timing.loaded = Date.now();
  await view.capturePage();
  const run = code => view.executeJavaScript(code);
  view.focus();
  async function settle() {
    // Drain click checks already queued by the denied popup handler.
    await isolated(999, [{ code: "true" }]);
  }
  async function press(y, button = "left") {
    await run(`window.inputDone = new Promise(resolve => {
      const target = ${y === 115 ? "frames[0]" : "window"};
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); resolve(true); };
      target.addEventListener("${button === "middle" ? "auxclick" : "click"}",
        () => channel.port2.postMessage(true), { capture: true, once: true });
    }); true`);
    timing = { input: Date.now(), y, button, openedBefore: opened.length, popupsBefore: popups.length };
    for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, x: 20, y, button, clickCount: 1 });
    await run("window.inputDone");
    timing.dispatched = Date.now();
    await settle();
  }
  async function click(url, target = "popup") {
    await run(`(() => {
      const url = ${JSON.stringify(url)};
      const button = document.querySelector("button");
      button.onclick = () => {
        if (!window.open(url, "_blank") && ${target === "fallback"}) location.assign(url);
      };
      document.querySelector("a").href = url;
      frames[0].document.querySelector("button").onclick = frames[0].Function("window.open(" + JSON.stringify(url) + ", '_blank')");
    })()`);
    await press({ popup: 20, fallback: 20, link: 70, child: 115 }[target]);
  }
  await run(`window.open("${pricing}", "_blank"); true`);
  await settle();
  assert.equal(opened.length, 0, "script-only popup");
  for (const [frame, selector, y] of [
    [0, "button", 20], [0, "a", 70], [0, "div", 270], [1, "a", 70], [1, "div", 270], [2, "button", 20],
  ]) {
    const count = popups.length;
    await run(`document.querySelector("a").href = "${pricing}?plan=go";
      document.querySelector("${selector}").onclick = event => {
        event.preventDefault();
        frames[${frame}].postMessage("${pricing}?plan=${["ultra", "plus", "pro"][frame]}", "*");
      }; true`);
    await press(y);
    await until("child popup", () => popups.length > count);
    await settle();
    assert.equal(popups.length, count + 1, "child attempted a popup");
    assert.equal(popups.at(-1), [studio + "preview", "", studio][frame]);
    assert.equal(opened.length, 0, "a child cannot borrow an unrelated click");
  }
  await run('document.querySelector("a").onclick = null');
  const plan = handoff + "?targetPath=%2Fdashboard&billing=plan";
  await click(plan + "&expectedSession=fixture-private-session&requireAuth=1&expectedAppUserId=A&expectedExternalWorkspaceId=W&ticket=fixture-private-ticket");
  assert.equal(opened.length, 1, "View plans should open the system browser");
  const query = new URL(opened[0]).searchParams;
  assert.equal(query.get("expectedAppUserId"), "A");
  assert.equal(query.get("expectedExternalWorkspaceId"), "W");
  assert.equal(query.get("requireAuth"), "1");
  assert.ok(!opened[0].includes("fixture-private"));
  await click(handoff + "?targetPath=%2Fdashboard&billing=recharge", "link");
  await click(handoff + "/?targetPath=%2Fzh%2Fpricing&plan=plus");
  await click(pricing + "/?plan=pro&code=fixture-private-code", "link");
  await click(pricing + "/?plan=pro", "link");
  assert.equal(opened.length, 4);
  assert.equal(new URL(opened[1]).searchParams.get("billing"), "recharge");
  assert.equal(new URL(opened[2]).searchParams.get("targetPath"), "/zh/pricing");
  assert.equal(opened[3], pricing + "/?plan=pro");
  for (const invalid of ["https://open-design.ai.invalid/pricing", "http://open-design.ai/pricing",
    pricing + "/buy", handoff + "/nested", "https://user@open-design.ai/pricing"]) await click(invalid);
  await click(pricing + "?plan=ultra", "child");
  await click(handoff + "?targetPath=%2Fpricing", "child");
  await view.loadURL(local + "redirect").catch(() => {});
  await settle();
  assert.equal(redirects, 1);
  assert.equal(intercepted, 1);
  assert.equal(view.getURL(), studio);
  assert.equal(opened.length, 4);
  await click(handoff + "?targetPath=%2Fpricing", "fallback");
  await click(handoff + "?targetPath=%2Fplans", "popup");
  await click(handoff + "?targetPath=%2Fcloud%2Fdashboard", "popup");
  assert.deepEqual(opened.slice(4).map(url => new URL(url).searchParams.get("targetPath")),
    ["/pricing", "/plans", "/cloud/dashboard"]);
  await click(studio + "auth/login");
  assert.equal(logins, 1);
  await click(pricing + "?plan=max");
  assert.equal(opened.length, 8);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /open-design\.ai\/pricing/);
  assert.ok(!notices[0].includes("fixture-private"));
  await run(`const link = document.querySelector("a");
    link.href = "${pricing}?plan=pro";
    link.target = "_blank";
    link.rel = "noreferrer";
    link.onclick = () => { link.href = "${origin}/zh/pricing/?plan=plus&od_entry_id=click"; };
    true`);
  await press(70);
  assert.equal(popups.at(-1), "");
  assert.deepEqual(opened.slice(8), [origin + "/zh/pricing/?plan=plus"]);
  await run(`link.onclick = event => {
    event.preventDefault();
    window.open("${origin}/ja/pricing/", "_blank", "noreferrer");
  }; true`);
  await press(70);
  assert.equal(opened.length, 9, "noreferrer cannot substitute another payment URL");

  // With no subframe sharing the page referrer, a button can still await
  // the in-flight Studio configuration probe before opening a popup.
  await run(`new Promise(resolve => {
    const frame = document.querySelectorAll("iframe")[2];
    frame.onload = () => resolve(true);
    frame.contentWindow.location.replace("${local}preview");
  })`);
  await run(`document.querySelector("button").onclick = () =>
    setTimeout(() => window.open("${origin}/de/pricing/", "_blank"), 400); true`);
  await press(20);
  await until("delayed billing", () => opened.length >= 10);
  assert.deepEqual(opened.slice(9), [origin + "/de/pricing/"]);
  await run(`document.querySelector("button").onclick = () =>
    window.open("${pricing}?plan=go&interval=invalid", "_blank", "noopener,noreferrer"); true`);
  await press(20);
  assert.equal(popups.at(-1), "");
  assert.deepEqual(opened.slice(10), [pricing + "?plan=go"]);
  await run(`link.href = "${origin}/ja/pricing/"; link.onclick = null;`);
  await press(70, "middle");
  assert.deepEqual(opened.slice(11), [origin + "/ja/pricing/"]);

  // Use the browser's normal origin-only referrer for cross-origin links.
  const docs = "https://github.com/nexu-io/openmotion/tree/main/docs";
  const base = "https://example.org/";
  await run(`document.head.insertAdjacentHTML("beforeend", '<meta name="referrer" content="strict-origin-when-cross-origin">');
    const action = document.querySelector("button");
    link.innerHTML = "<strong>AI reply</strong>";
    document.body.insertAdjacentHTML("beforeend", "<textarea></textarea>");
    document.querySelector("textarea").focus();
    window.unloads = 0;
    window.onbeforeunload = () => { window.unloads++; return "draft"; };
    true`);
  assert.equal(await hasUnsent(view), false);
  await view.insertText("unsent draft");
  const expected = [...opened];
  async function check(label, setup, y, destination, popupCount = 0) {
    const before = popups.length;
    await run(setup + "; true");
    if (y) await press(y);
    if (popupCount) await until(label, () => popups.length >= before + popupCount);
    if (destination) {
      expected.push(destination);
      await until(label, () => opened.length >= expected.length);
    }
    await settle();
    assert.deepEqual(opened, expected, label);
    assert.equal(actualURL(), local);
    assert.equal(await hasUnsent(view), true, label);
    assert.equal(await run("window.unloads"), 0, label);
    assert.equal(await run("document.querySelector('textarea').value"), "unsent draft");
  }
  await check("no click", `window.open("${base}automatic")`);
  await check("automatic navigation", `location.assign("${base}automatic")`);
  await check("untrusted click", `link.href="${base}synthetic"; link.click()`);
  await check("Help Documentation", `link.href="${docs}"; link.rel="noopener noreferrer"`, 70, docs);
  await check("AI reply in a new tab", `link.rel=""; link.href="${base}reply"`, 70, base + "reply");
  await check("same tab", `link.target="_self"; link.href="${base}current"`, 70, base + "current");
  await check("website terms in the same tab", `link.href="${origin}/terms/"`, 70, origin + "/terms/");
  await check("website query", `link.href="${origin}/privacy/?code=fixture"`, 70);
  await check("normalized website path", `link.href="${origin}/cloud/%2e%2e/faq/"`, 70);
  await check("rewritten href", `link.onclick=()=>{link.href="${base}final"}`, 70, base + "final");
  await check("substitution", `link.onclick=e=>{e.preventDefault();window.open("${base}wrong")}`, 70);
  await check("navigation substitution", `link.onclick=e=>{e.preventDefault();location.assign("${base}wrong")}`, 70);
  await check("synchronous button", `action.onclick=()=>window.open("${base}button","_blank","noreferrer")`, 20, base + "button");
  await check("window delegate", `action.onclick=null; window.addEventListener("click",
    () => window.open("${base}delegate"), { once: true })`, 20, base + "delegate");
  await check("one popup per click", `action.onclick=()=>{window.open("${base}first");window.open("${base}second")}`, 20, base + "first", 2);
  await check("delayed button", `action.onclick=()=>setTimeout(()=>window.open("${base}later"),100)`, 20, undefined, 1);
  await check("child", `frames[0].document.querySelector("button").onclick=frames[0].Function('window.open("${base}child")')`, 115);
  for (const delay of [null, 0, 1, 10, 50]) {
    await check("child borrows button " + (delay ?? "immediately"),
      `action.onclick=()=>frames[1].postMessage({url:"${base}borrow-${delay}",delay:${delay}},"*")`, 20, undefined, 1);
  }
  await check("POST", `action.onclick=()=>{
    const form=document.createElement("form"); form.method="post"; form.target="_blank";
    form.action="${base}post"; form.innerHTML="<input name=x value=y>"; document.body.append(form); form.submit();
  }`, 20);
  for (const url of ["http://example.org/", "file:///fixture", "javascript:void(0)", "data:,fixture", "od://fixture",
    "custom:fixture", "https://127.1/", "https://10.1.1.1/", "https://localhost/", "https://user@example.org/"]) {
    await check("blocked " + url, `action.onclick=()=>window.open(${JSON.stringify(url)})`, 20);
  }
  await check("browser failure", `action.onclick=()=>window.open("${base}?private=fixture&plan=max")`, 20, base + "?private=fixture&plan=max");
  assert.deepEqual(notices.slice(1), ["Could not open the browser."]);
  server.close();
  win.destroy();
  console.log("PASS ordinary and billing links, filtering, deduplication, login and browser failure");
  app.exit(0);
}).catch(error => { console.error(error, timing); app.exit(1); });
