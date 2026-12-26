import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { browserTarget } from "../dist/external-link.js";

const site = "https://example.org/";
const docs = "https://github.com/nexu-io/openmotion/tree/main/docs";
const pricing = "https://open-design.ai/pricing";

it("accepts ordinary public HTTPS URLs and keeps billing sanitization separate", () => {
  for (const url of [docs, site + "answer?q=1#part", "https://8.8.8.8/", "https://[2606:4700:4700::1111]/",
    "https://例子.中国/", site.padEnd(2048, "a")]) {
    assert.deepEqual(browserTarget(url), { billing: false, url: new URL(url).href });
  }
  assert.deepEqual(browserTarget(pricing + "?plan=go&ticket=discard"), { billing: true, url: pricing + "?plan=go" });
  for (const url of [pricing + "?billing=other", pricing + "/buy", "https://open-design.ai/studio/auth/login",
    "https://apps.open-design.ai/auth/login", "https://open-design.ai.:443/pricing", "https://open-design.ai:8443/pricing"]) {
    assert.equal(browserTarget(url), undefined, url);
  }
});

it("opens query-free website pages while keeping authentication, billing and cloud routes private", () => {
  const origin = "https://open-design.ai";
  for (const path of ["/", "/terms/", "/privacy/", "/refund-policy/", "/faq/", "/about/", "/careers/",
    "/affiliates/", "/cloud", "/cloud/", "/cloud/dashboard", "/cloud/dashboard/", "/terms/#section"]) {
    assert.deepEqual(browserTarget(origin + path), { billing: false, url: origin + path });
  }
  for (const path of ["/?code=x", "/terms/?state=x", "/cloud/dashboard?token=x", "/faq/?other=x",
    "/cloud/login", "/cloud/dashboard/settings", "/CLOUD/%6cogin", "/studio", "/studio/project",
    "/API/user", "/auth/login", "/oauth", "/oAuth/authorize", "/pricing/other", "/zh/pricing/other",
    "/%73tudio/auth/login", "/%41uth", "/a%70i/user", "/%70ricing", "/%2561uth", "/%zz",
    "/x%2Fy", "/x%5cy", "/x%252fy", "/x/../terms", "/x/%2e./faq", "/x//y", "//terms/",
    "/studio/auth/upgrade-handoff?billing=bad", "/pricing?requireAuth=1"]) {
    assert.equal(browserTarget(origin + path), undefined, path);
  }
  assert.equal(browserTarget("https://apps.open-design.ai/terms/"), undefined);
});

it("keeps public IPv4 neighbors outside reserved prefix boundaries", () => {
  for (const host of ["100.63.255.255", "100.128.0.0", "172.15.255.255", "172.32.0.0",
    "192.169.0.1", "198.20.0.0", "223.255.255.255"]) {
    assert.equal(browserTarget("https://" + host)?.billing, false, host);
  }
  for (const host of ["100.127.255.255", "172.16.0.0", "192.0.2.1", "198.19.255.255", "255.255.255.255"]) {
    assert.equal(browserTarget("https://" + host), undefined, host);
  }
});

it("rejects credentials, non-HTTPS, malformed hosts and long URLs before opening", () => {
  for (const url of ["http://example.org", "file:///fixture", "javascript:void(0)", "data:,x", "od://connect", "custom:open",
    "//example.org", "https://@example.org", "https://name:password@example.org", "https://example.org\\other",
    "https://example.org/\nx", "https://-bad.org", "https://bad-.org", "https://a..org", "https://a_b.org",
    "https://" + "a".repeat(64) + ".org", site.padEnd(2049, "a"), site + "字".repeat(300)]) {
    assert.equal(browserTarget(url), undefined, url);
  }
});

it("rejects local names, private, loopback and reserved address literals including aliases", () => {
  for (const host of ["localhost", "localhost.", "a.localhost", "host.local", "intranet", "x.home.arpa", "router.lan",
    "0", "127.1", "0177.0.0.1", "2130706433", "0x7f000001", "10.0.1.2", "100.64.1.2", "169.254.169.254",
    "172.31.2.3", "192.168.0.1", "224.0.0.1", "[::1]", "[::]", "[::ffff:127.0.0.1]", "[fc00::1]",
    "[fe80::1]", "[ff02::1]", "[2002:7f00:1::]", "[2001:db8::1]"]) {
    assert.equal(browserTarget("https://" + host + ":8000/"), undefined, host);
  }
});

// Exercise the actual isolated preload and main handler together. Only event
// delivery, time and Electron's browser boundary are supplied by this fixture.
const electron = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const powerMonitor = new EventEmitter();
  export const dialog = {}, shell = {}, net = {}, BrowserWindow = {}, session = {}, Menu = {}, app = {}, clipboard = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: electron, shortCircuit: true } : next(name, context);
  },
});
const { shell, Menu } = await import(electron);
const { attachStudio, studio } = await import("../dist/studio.js");
const { attachContextMenu } = await import("../dist/context-menu.js");
hooks.deregister();

class Element {
  matches(selector: string) { return selector.includes("button"); }
}
class Anchor extends Element {
  href = docs;
  hasAttribute() { return true; }
}
class Events {
  handlers = new Map<string, Function[]>();
  addEventListener(type: string, fn: Function) {
    this.handlers.set(type, [...this.handlers.get(type) ?? [], fn]);
  }
  removeEventListener(type: string, fn: Function) {
    this.handlers.set(type, this.handlers.get(type)?.filter(handler => handler !== fn) ?? []);
  }
  emit(type: string, event: object, during?: () => void) {
    const [capture] = this.handlers.get(type) ?? [];
    capture?.(event);
    during?.();
    for (const fn of this.handlers.get(type)?.slice(1) ?? []) fn(event);
  }
}
const window = Object.assign(new Events(), {
  navigation: new Events(), top: {}, open: (_url: string) => {},
  nextButtonBoundary: (_edge: string): Promise<number> => Promise.reject(),
  takeLinkClick: (): unknown => undefined,
});
window.top = window;
Object.assign(globalThis, { window, document: new Events(), Element, HTMLAnchorElement: Anchor, EventTarget: Events });
await import("../dist/payment-preload.cjs");

function fixture(t: import("node:test").TestContext) {
  const opened: string[] = [];
  shell.openExternal = async (url: string) => opened.push(url);
  window.emit("blur", {});
  let popup: (details: object) => { action: string };
  const mainFrame = { url: studio, isDestroyed: () => false, framesInSubtree: [] };
  const view = Object.assign(new EventEmitter(), {
    mainFrame, getURL: () => studio, isDestroyed: () => false, isCrashed: () => false,
    session: { registerPreloadScript() {} },
    setWindowOpenHandler(fn: typeof popup) { popup = fn; },
    async executeJavaScriptInIsolatedWorld(id: number, [{ code }]: { code: string }[]) {
      assert.equal(id, 999);
      if (code.includes("nextButtonBoundary")) return window.nextButtonBoundary(code.includes("start") ? "start" : "end");
      assert.equal(code, "window.takeLinkClick?.()");
      return window.takeLinkClick();
    },
  });
  const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => false, isEnabled: () => true });
  attachStudio(win, false, () => {});
  attachContextMenu(win, false, []);
  view.emit("dom-ready");
  t.after(() => { win.emit("closed"); });
  const anchor = new Anchor();
  function click(node: Element = anchor, isTrusted = true, during?: () => void) {
    window.emit("click", { type: "click", isTrusted, composedPath: () => [node] }, during);
  }
  function open(url: string, referrer = "", postBody?: object) {
    assert.equal(popup({ url, referrer: { url: referrer }, postBody }).action, "deny");
  }
  function navigate(url: string, type = "will-navigate", initiator: object = mainFrame) {
    let cancelled = false;
    view.emit(type, { url, isMainFrame: true, initiator, preventDefault() { cancelled = true; } });
    assert.ok(cancelled);
  }
  function context(url: string) {
    Menu.buildFromTemplate = (items: Electron.MenuItemConstructorOptions[]) => ({
      popup() { (items.find(item => item.label === "Open in Browser")!.click as () => void)(); },
    });
    view.emit("context-menu", {}, { frame: mainFrame, frameURL: studio, selectionText: "", editFlags: {}, linkURL: url });
  }
  window.open = url => open(url);
  return { opened, click, anchor, open, navigate, context };
}

it("hands project files to the browser only after a matching click and without session parameters", async t => {
  const f = fixture(t);
  for (const base of [studio, "https://apps.open-design.ai/"]) {
    const project = base + "api/projects/one/";
    const file = project + "raw?path=folder%2Fa.html";
    const raw = file + "&ticket=discard#discard";
    const powered = project + "powered/demo.html";
    f.anchor.href = raw;
    f.open(raw);
    f.click();
    f.open(powered);
    await setImmediate();
    assert.ok(!f.opened.includes(powered));
    assert.ok(!f.opened.includes(file));
    f.click();
    f.open(raw);
    await setImmediate();
    assert.equal(f.opened.at(-1), file);
    f.anchor.href = powered;
    f.click();
    f.navigate(powered);
    await setImmediate();
    assert.equal(f.opened.at(-1), powered);
    assert.equal(browserTarget(powered + "?path=discard&token=discard")?.url, powered);
    assert.equal(browserTarget(project + "preview/fixture/index.html"), undefined);
    assert.equal(browserTarget(project + "raw/../editor"), undefined);
  }
  assert.equal(f.opened.length, 4);
});

it("matches the final anchor href and shares a cooldown with the native menu and billing", async t => {
  const f = fixture(t);
  f.click();
  f.anchor.href = site;
  f.open(site, "https://open-design.ai/");
  f.open(docs);
  await setImmediate();
  f.context(site);
  f.click();
  f.open(pricing + "?ticket=discard", studio);
  await setImmediate();
  f.context(pricing);
  assert.deepEqual(f.opened, [site, pricing]);
});

it("requires a fresh real main-frame click and denies POST, redirects, frame navigation and substitutions", async t => {
  const f = fixture(t);
  f.open(docs);
  f.navigate(docs);
  f.click(f.anchor, false);
  f.open(docs);
  f.click();
  const clock = t.mock.method(performance, "now", () => 1000000 + performance.timeOrigin);
  f.open(docs);
  clock.mock.restore();
  f.click();
  f.open(docs, studio, {});
  f.navigate(docs, "will-redirect");
  f.navigate(docs, "will-navigate", {});
  f.open(docs, studio + "preview");
  f.open(site);
  f.open(docs);
  await setImmediate();
  assert.deepEqual(f.opened, []);
  f.click();
  f.navigate(docs);
  await setImmediate();
  assert.deepEqual(f.opened, [docs]);
});

it("rejects early, late and unrelated button popups regardless of wall-clock skew", async t => {
  const f = fixture(t);
  const button = new Element();
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  for (const offset of [-20, -1, 0, 1, 10, 20, 50]) {
    f.open(site + "early");
    f.click(button);
    await setImmediate();
    now += offset;
    f.open(site + "late");
    await setImmediate();
    f.click(button, true, () => f.navigate(docs));
    await setImmediate();
  }
  assert.deepEqual(f.opened, []);
});

it("allows only the first ordinary popup inside a trusted dispatch", async t => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Deliver the start marker before window.open and the end marker after.
  const start = window.handlers.get("click")![0]!;
  const event = { type: "click", isTrusted: true, composedPath: () => [new Element()] };
  start(event);
  await setImmediate();
  const end = window.handlers.get("click")!.at(-1)!;
  end(event);
  f.open(site);
  f.open(docs);
  await setImmediate();
  assert.deepEqual(f.opened, [site]);
});

it("cancels same-tab external navigation before unload and forwards only the clicked destination", async t => {
  const f = fixture(t);
  function sameTab(url: string) {
    let cancelled = false;
    window.navigation.emit("navigate", {
      destination: { url }, isTrusted: true, cancelable: true, downloadRequest: null,
      preventDefault() { cancelled = true; },
    });
    return cancelled;
  }
  assert.ok(sameTab(docs));
  f.click();
  assert.ok(sameTab(site));
  assert.equal(sameTab(studio), false);
  assert.equal(sameTab(studio + "auth/login"), false);
  assert.equal(sameTab(pricing), false);
  await setImmediate();
  assert.deepEqual(f.opened, []);
  f.click();
  assert.ok(sameTab(docs));
  await setImmediate();
  assert.deepEqual(f.opened, [docs]);
});

it("observes the first Studio load promise only and rejects recovery pages", async t => {
  for (const mode of ["success", "safe", "failed", "cancelled"]) {
    let url = "";
    const loaded = Promise.withResolvers<void>();
    const view = Object.assign(new EventEmitter(), {
      session: { registerPreloadScript() {} }, setWindowOpenHandler() {},
      isDestroyed: () => false, getURL: () => url,
      loadURL(target: string) { url = target; return loaded.promise; },
    });
    const win = Object.assign(new EventEmitter(), { webContents: view });
    t.after(() => { win.emit("closed"); });
    const facts: string[] = [];
    const open = attachStudio(win, false, () => {}, mode === "safe", undefined, { record: fact => facts.push(fact) });
    open();
    assert.deepEqual(facts, []);
    if (mode === "failed" || mode === "cancelled") loaded.reject({ code: mode === "failed" ? "ERR_FAILED" : "ERR_ABORTED" });
    else loaded.resolve();
    await loaded.promise.catch(() => {});
    open();
    await Promise.resolve();
    assert.deepEqual(facts, mode === "cancelled" ? [] : [mode === "success" ? "loaded" : "failed"]);
  }
});
