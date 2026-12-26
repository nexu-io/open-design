// Run in a separate Node process. Only the browser, native UI and Studio are doubles.
import { registerHooks } from "node:module";
import { createServer, get, Server } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";

const { browser, fault = "ok", language = "en", zone = "UTC", clock = "normal" } = JSON.parse(process.argv[2]);
process.env.TZ = zone;
const zh = language === "zh";
const notices = [];
let navigation, focused = false, launched = false, returned = false, exchanges = 0;
const occupied = createServer();
occupied.listen(0, "127.0.0.1");
await once(occupied, "listening");
if (fault === "firewall" || fault === "ipv6-only") {
  Server.prototype.listen = function () {
    queueMicrotask(() => this.emit("error", Error(fault === "firewall" ? "EACCES" : "EADDRNOTAVAIL")));
    return this;
  };
}
const instant = Date.parse(clock === "dst-end" ? "2026-11-01T08:59:59Z" : "2026-03-08T09:59:59Z");
if (clock !== "normal") Date.now = () => instant;
const session = { fromPartition: () => ({
  clearAuthCache: async () => {}, clearData: async () => {},
  cookies: { get: async () => [{ value: "fixture", path: "/studio", httpOnly: true, secure: true }] },
  async fetch(url) {
    exchanges++;
    if (fault === "portal") return new Response("<html>Wi-Fi sign in</html>");
    if (fault === "proxy-auth") return new Response(null, { status: 407 });
    if (fault === "dns") throw Error("ERR_NAME_NOT_RESOLVED");
    if (fault === "root") throw Error("ERR_CERT_AUTHORITY_INVALID");
    if (fault === "date") throw Error("ERR_CERT_DATE_INVALID");
    const user = { id: "fixture" };
    return Response.json(url.endsWith("/exchange") ? { ok: true, user, workspaceId: "W" }
      : { authenticated: true, user, activeWorkspaceId: "W" });
  },
}) };
const shell = { async openExternal(raw) {
  launched = true;
  if (fault === "no-browser") throw Error("No application registered");
  if (fault === "refused") return;
  const start = new URL(raw);
  const target = new URL(start.searchParams.get("redirect_uri"));
  assert.equal(target.hostname, "127.0.0.1");
  assert.equal(target.protocol, "http:");
  assert.notEqual(+target.port, occupied.address().port);
  target.searchParams.set("code", "fixture");
  target.searchParams.set("state", start.searchParams.get("state"));
  if (clock !== "normal") Date.now = () => instant + 2000;
  navigation = new Promise((resolve, reject) => {
    get(target, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document",
      ...(browser && { "user-agent": browser === "safari" ? "Mozilla/5.0 Version/18.0 Safari/605.1.15" : "Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36" }),
    } }, response => {
      returned = response.statusCode === 200;
      response.resume();
      response.once("end", resolve);
    }).on("error", reject);
  });
} };
const dialog = { async showMessageBox(_, options) { notices.push(options); return { response: 1 }; } };
globalThis.fixture = { session, shell, dialog, app: { focus() {} }, BrowserWindow: class {} };
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "electron") return { shortCircuit: true,
    url: "data:text/javascript,export const {session,shell,dialog,app,BrowserWindow}=globalThis.fixture" };
  return next(specifier === "./studio.js" ? "./project-route.js" : specifier, context);
} });
const { requestLogin } = await import("../../../dist/login-action.js");
const win = { isDestroyed: () => false, isMinimized: () => false, isVisible: () => true, show() {}, focus() { focused = true; } };
const result = await requestLogin(win, zh, new AbortController().signal);
await navigation;
occupied.close();
assert.ok(focused);
assert.equal(launched, !["firewall", "ipv6-only"].includes(fault));
if (fault === "ok") {
  assert.ok(returned && exchanges === 2 && result?.accountId === "fixture" && !notices.length);
} else {
  assert.equal(result, undefined);
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].buttons, zh ? ["重试", "取消"] : ["Retry", "Cancel"]);
  const expected = {
    "no-browser": /browser|浏览器/i, refused: /browser|浏览器/i,
    firewall: /firewall|local|防火墙|本地/i, "ipv6-only": /IPv4|local|本地/i,
    "proxy-auth": /proxy|代理/i, root: /certificate|证书/i, date: /date|time|日期|时间/i,
    portal: /wi-fi|portal|网络登录|认证/i, dns: /connection|网络/i,
  };
  if (!expected[fault].test(notices[0].message)) {
    console.log("Missing guidance for " + fault);
    process.exitCode = 1;
  }
}

if (!process.exitCode) console.log("PASS login");
