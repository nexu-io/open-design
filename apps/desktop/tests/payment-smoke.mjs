// Run after build under Electron/Xvfb. Only the loopback fixture is reachable.
import { app, BrowserWindow, dialog, shell } from "electron";
import { once } from "node:events";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { attachStudio, studio } from "../dist/studio.js";

app.setPath("userData", process.env.OD_SMOKE_ROOT);
app.on("window-all-closed", () => {});
const origin = new URL(studio).origin;
const handoff = studio + "auth/upgrade-handoff";
const pricing = origin + "/pricing";
const opened = [], notices = [];
let logins = 0, redirects = 0, intercepted = 0;
shell.openExternal = async url => {
  opened.push(url);
  if (url.endsWith("plan=max")) throw Error("fixture-private-error");
};
dialog.showErrorBox = (_, message) => notices.push(message);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: true, webPreferences: { partition: "billing-test", sandbox: true, contextIsolation: true } });
  const view = win.webContents;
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
        onmessage = ({ data }) => setTimeout(() => window.open(data, "_blank"), 50);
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
    const url = details.referrer.url.replace(local, studio);
    popups.push(url);
    return callback({ ...details, referrer: { ...details.referrer, url } });
  });
  attachStudio(win, false, () => { logins++; });
  view.on("will-redirect", event => {
    if (event.url === pricing + "?plan=pro") intercepted++;
  });
  await win.loadURL(local);
  const run = code => view.executeJavaScript(code);
  function press(y, button = "left") {
    for (const type of ["mouseDown", "mouseUp"]) view.sendInputEvent({ type, x: 20, y, button, clickCount: 1 });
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
    press({ popup: 20, fallback: 20, link: 70, child: 115 }[target]);
    await delay(90);
  }
  await run(`window.open("${pricing}", "_blank"); true`);
  await delay(90);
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
    press(y);
    await delay(160);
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
  await delay(90);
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
  press(70);
  await delay(120);
  assert.equal(popups.at(-1), "");
  assert.deepEqual(opened.slice(8), [origin + "/zh/pricing/?plan=plus"]);
  await run(`link.onclick = event => {
    event.preventDefault();
    window.open("${origin}/ja/pricing/", "_blank", "noreferrer");
  }; true`);
  press(70);
  await delay(120);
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
  press(20);
  await delay(590);
  assert.deepEqual(opened.slice(9), [origin + "/de/pricing/"]);
  await run(`document.querySelector("button").onclick = () =>
    window.open("${pricing}?plan=go&interval=invalid", "_blank", "noopener,noreferrer"); true`);
  press(20);
  await delay(120);
  assert.equal(popups.at(-1), "");
  assert.deepEqual(opened.slice(10), [pricing + "?plan=go"]);
  await run(`link.href = "${origin}/ja/pricing/"; link.onclick = null;`);
  press(70, "middle");
  await delay(120);
  assert.deepEqual(opened.slice(11), [origin + "/ja/pricing/"]);
  server.close();
  win.destroy();
  console.log("PASS billing links, filtering, deduplication, login and browser failure");
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
