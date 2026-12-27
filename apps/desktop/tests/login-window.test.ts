import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = { focus() {} }, dialog = {}, session = {}, shell = {}, net = {};
  export class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.urls = [];
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: fn => this.open = fn,
      });
      session.child = this;
    }
    setTitle(title) { this.title = title; }
    async loadURL(url) { this.urls.push(url); }
    isDestroyed() { return !!this.closed; }
    destroy() { this.closed = true; this.emit("closed"); }
  }
`);
const windowModule = new URL("../dist/login-window.js", import.meta.url);
const embedded = "data:text/javascript," + encodeURIComponent(
  `export * from "${windowModule.href}"; export const useSystemBrowser = false;`);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "electron") return { url: native, shortCircuit: true };
    if (name === "./login-window.js" && context.parentURL?.endsWith("?embedded")) {
      return { url: embedded, shortCircuit: true };
    }
    return next(name, context);
  },
});
const { dialog, session, shell } = await import(native);
const { loginDestination, allowLoginResource, useSystemBrowser } = await import(windowModule.href);
const { trackLoginActivation } = await import("../dist/editor-visibility.js");
const { requestLogin: requestBrowser } = await import("../dist/login-action.js");
const { requestLogin } = await import("../dist/login-action.js?embedded");
hooks.deregister();

const studio = "https://open-design.ai/studio/";
const cloud = "https://open-design.ai/cloud/";
const amr = "https://amr-api.open-design.ai/api/";
const github = "https://github.com/";
const challenge = "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile";
const google = "https://accounts.google.com/o/oauth2/v2/auth";
const apple = "https://appleid.apple.com/auth/authorize";
const marker = "private-fixture";
const cookie = { name: "om_session", value: marker, httpOnly: true, secure: true, path: "/studio" };

it("uses the browser by default and leaves both sessions untouched when switching is declined", async () => {
  assert.equal(useSystemBrowser, true);
  let opened = false;
  shell.openExternal = async () => { opened = true; };
  dialog.showMessageBox = async (_, options) => {
    assert.deepEqual(options.buttons, ["换账号", "取消"]);
    assert.match(options.message, /浏览器会先退出.*中途取消.*不会恢复/);
    return { response: 1 };
  };
  assert.equal(await requestBrowser({ isDestroyed: () => false }, true, new AbortController().signal, true), undefined);
  assert.equal(opened, false);
});

it("allows login documents, GitHub 2FA and framed Turnstile only in their intended contexts", () => {
  for (const url of [studio + "auth/login", cloud + "login?redirect=x", cloud + "register", cloud + "verify-email",
    amr + "auth/oauth2/authorize", amr + "auth/callback/github", github + "login/oauth/authorize",
    github + "login", github + "session", github + "sessions/two-factor", github + "sessions/two-factor/otp",
    github + "sessions/verified-device"]) assert.equal(loginDestination(url), "login", url);
  assert.equal(loginDestination(challenge, false), "login");
  assert.equal(loginDestination(studio + "auth/callback", false), "deny");
  assert.equal(loginDestination(studio + "auth/callback"), "callback");
  assert.equal(loginDestination(studio), "studio");
  assert.equal(loginDestination(google), "google");
  for (const url of [challenge, "file:///login", "javascript:alert(1)", "http://open-design.ai/cloud/login",
    "https://open-design.ai.evil.test/cloud/login", "https://user@github.com/login", "https://github.com:444/login",
    "https://github.com.evil.test/login", github + "other/repo", studio + "project", studio + "auth/desktop/start",
    cloud + "login%2fadmin", cloud + "settings", amr + "authz", amr + "v1/auth/providers",
    "https://github.githubassets.com/login", "https://appleid.apple.com/account", "not a URL"]) {
    assert.equal(loginDestination(url), "deny", url);
  }
  assert.ok(allowLoginResource(amr + "v1/auth/providers"));
  assert.ok(allowLoginResource("https://github.githubassets.com/assets/login.js"));
  assert.ok(!allowLoginResource(google));
  assert.ok(!allowLoginResource(github + "other/repo"));
  assert.ok(!allowLoginResource("https://other.test/collect"));
});

function start(zh = false) {
  const messages: string[] = [];
  const cookies = [{ ...cookie }];
  let cleared = false, calls = 0;
  const identity = { authenticated: true, user: { id: "A" }, activeWorkspaceId: "W" };
  const pending = Object.assign(new EventEmitter(), {
    webRequest: {
      onBeforeRequest(fn) { this.check = fn; },
      onCompleted(filter, fn) { this.completed = fn; },
      onErrorOccurred(filter, fn) { this.error = fn; },
    },
    setPermissionRequestHandler(fn) { this.permission = fn; },
    setPermissionCheckHandler(fn) { this.allowed = fn; },
    setDevicePermissionHandler(fn) { this.device = fn; },
    cookies: { async get() { return cookies; } },
    async fetch(url, options) {
      assert.equal(url, studio + "auth/me");
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "include");
      assert.ok(session.child.closed);
      return Response.json(++calls === 1 ? { authenticated: true, user: { id: "A" }, activeWorkspaceId: "W" } : identity);
    },
    async clearData() { cleared = true; },
    async clearAuthCache() { this.authCleared = true; },
  });
  session.fromPartition = (name, options) => {
    assert.match(name, /^login-[a-f0-9]{32}$/);
    assert.equal(options.cache, false);
    return pending;
  };
  dialog.showMessageBox = async (_, options) => {
    messages.push(options.message);
    return { response: 1 };
  };
  const parent = { isFocused: () => true, isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {} };
  const controller = new AbortController();
  const attempt = requestLogin(parent, zh, controller.signal);
  const child = session.child;
  const view = child.webContents;
  const blocked = (event: string, url: string, isMainFrame = true) => {
    let prevented = false;
    view.emit(event, { url, isMainFrame, preventDefault() { prevented = true; } });
    return prevented;
  };
  function finish() {
    assert.ok(!blocked("will-frame-navigate", studio + "auth/callback?code=" + marker));
    assert.ok(!blocked("will-redirect", studio));
    view.emit("did-navigate", {}, studio, 200);
  }
  return { pending, attempt, child, parent, controller, view, messages, identity, cookies, blocked, finish,
    cleared: () => cleared, calls: () => calls };
}

it("denies login documents in subframes and ambiguous resource paths before URL normalization", async () => {
  const a = start();
  const check = (resourceType: string, url: string, cancel: boolean) => {
    let result;
    a.pending.webRequest.check({ resourceType, url }, decision => { result = decision.cancel; });
    assert.equal(result, cancel, url);
  };
  for (const url of [cloud + "login", studio + "auth/login", amr + "auth/oauth2/authorize",
    github + "login", github + "session", google, apple, "https://challenges.cloudflare.com/turnstile/v0/api.js"]) {
    assert.equal(loginDestination(url, false), "deny", url);
    assert.ok(a.blocked("will-frame-navigate", url, false));
    assert.ok(a.blocked("will-redirect", url, false));
    check("subFrame", url, true);
  }
  check("subFrame", challenge, false);
  for (const base of [cloud, amr + "auth/"]) {
    for (const suffix of ["login%2fadmin", "x%5Cy", "x\\y", "x//y", "x/%2e/login", "x/%2E%2e/login", "x%252fy"]) {
      assert.ok(!allowLoginResource(base + suffix), base + suffix);
      check("xhr", base + suffix, true);
    }
    check("xhr", base + "login?redirect=%2fcloud%2flogin", false);
    check("script", base + "assets/valid%20name.js", false);
  }
  a.child.destroy();
  await a.attempt;
  assert.deepEqual(a.messages, []);
});

it("keeps the editor intact, denies privileges, popups and external redirects, and cancels on close", async () => {
  const a = start();
  const { webPreferences: prefs, parent } = a.child.options;
  assert.equal(parent, a.parent);
  assert.equal(prefs.session, a.pending);
  assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.preload);
  assert.equal(a.pending.allowed(), false);
  assert.equal(a.pending.device(), false);
  a.pending.permission(null, "camera", allowed => assert.equal(allowed, false));
  assert.deepEqual(a.child.urls, [studio + "auth/login"]);
  assert.ok(a.blocked("will-frame-navigate", "https://other.test/?code=" + marker));
  assert.ok(a.blocked("will-frame-navigate", "https://other.test/", false));
  assert.ok(a.blocked("will-frame-navigate", studio));
  assert.ok(!a.blocked("will-frame-navigate", challenge, false));
  assert.equal(a.child.open({ url: "https://other.test/" }).action, "deny");
  assert.equal(a.child.open({ url: github + "login" }).action, "deny");
  assert.deepEqual(a.child.urls, [studio + "auth/login", github + "login"]);
  a.view.emit("did-navigate", {}, github + "login?state=" + marker, 200);
  assert.equal(a.child.title, "github.com — OpenDesign");
  a.child.destroy();
  assert.equal(await a.attempt, undefined);
  assert.equal(a.calls(), 0);
  assert.ok(a.cleared() && a.pending.authCleared);
  assert.deepEqual(a.messages, []);
});

it("blocks an external redirect and offers retry instead of waiting on a blank window", async () => {
  const a = start();
  assert.ok(a.blocked("will-redirect", "https://other.test/?code=" + marker));
  assert.equal(await a.attempt, undefined);
  assert.equal(a.calls(), 0);
  assert.equal(a.messages.length, 1);
  assert.match(a.messages[0], /failed/);
  assert.ok(a.child.closed);
});

it("blocks Google, explains email sign-in and restores the login form", async () => {
  const a = start();
  assert.ok(a.blocked("will-frame-navigate", google));
  await tick();
  assert.equal(a.messages[0], "Use the same Google email address, verify the code we send you and set a password to access your existing account.");
  assert.deepEqual(a.child.urls, [studio + "auth/login", studio + "auth/login"]);
  a.controller.abort();
  assert.equal(await a.attempt, undefined);
  assert.equal(a.child.closed, true);
  assert.equal(a.messages.length, 1);
});

it("blocks Apple authorization with same-email guidance for links, redirects and popups", async () => {
  for (const event of ["will-frame-navigate", "will-redirect", "popup"]) {
    const a = start(event === "popup");
    const url = apple + "?state=" + marker;
    if (event === "popup") assert.equal(a.child.open({ url }).action, "deny");
    else assert.ok(a.blocked(event, url));
    await tick();
    assert.equal(a.messages.length, 1);
    assert.match(a.messages[0], /same Apple email|Apple 用户请输入同一个邮箱/);
    if (event !== "popup") {
      assert.match(a.messages[0], /If you chose Hide My Email, this beta can't open that account yet\. Using a different email creates a new account\.$/);
    } else {
      assert.match(a.messages[0], /\n\n当时选了「隐藏邮件地址」的，这一版还进不了原来的账号；换别的邮箱会新建一个账号。$/);
    }
    assert.deepEqual(a.child.urls, [studio + "auth/login", studio + "auth/login"]);
    assert.ok(!allowLoginResource(url));
    a.child.destroy();
    await a.attempt;
  }
});

it("waits for a delayed provider dialog to close before showing a timeout", async t => {
  let timeout: AbortController;
  t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  for (const provider of [google, apple]) {
    timeout = new AbortController();
    const a = start();
    const closing = Promise.withResolvers<{ response: number }>();
    const prompts: string[] = [];
    dialog.showMessageBox = async (_, options) => {
      prompts.push(options.message);
      return prompts.length === 1 ? closing.promise : { response: 1 };
    };
    assert.ok(a.blocked("will-frame-navigate", provider));
    assert.ok(a.blocked("will-frame-navigate", provider));
    timeout.abort();
    await tick();
    await tick();
    assert.ok(a.child.closed);
    assert.equal(prompts.length, 1);
    closing.resolve({ response: 0 });
    assert.equal(await a.attempt, undefined);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /timed out/);
    assert.deepEqual(a.child.urls, [studio + "auth/login"]);
  }
});

it("gives each Cloud sign-in document a fresh deadline after a slow first hop", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const route of ["login", "register", "forgot-password"]) {
    const a = start();
    t.mock.timers.tick(25_000);
    await tick();
    assert.ok(!a.child.closed);
    a.view.emit("did-navigate", {}, cloud + "login", 200);
    t.mock.timers.tick(18_000);
    a.view.emit("did-navigate", {}, cloud + route + "/?step=1", 200);
    t.mock.timers.tick(19_999);
    await tick();
    assert.ok(!a.child.closed);
    t.mock.timers.tick(1);
    assert.equal(await a.attempt, undefined);
    assert.match(a.messages[0], /security check/);
  }
});

it("times out a new in-page challenge but leaves reused verification alone", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const route of ["login", "register", "forgot-password"]) {
    const a = start();
    a.view.emit("did-navigate", {}, cloud + "login", 200);
    a.pending.webRequest.completed({ resourceType: "subFrame", statusCode: 200 });
    a.view.emit("did-navigate-in-page", {}, cloud + route + "?step=2", true);
    t.mock.timers.tick(25_000);
    await tick();
    assert.ok(!a.child.closed);
    const request = route === "register"
      ? { resourceType: "script", url: "https://challenges.cloudflare.com/turnstile/v0/api.js" }
      : { resourceType: "subFrame", url: challenge };
    a.pending.webRequest.check(request, ({ cancel }) => assert.ok(!cancel));
    t.mock.timers.tick(19_999);
    await tick();
    assert.ok(!a.child.closed);
    t.mock.timers.tick(1);
    assert.equal(await a.attempt, undefined);
    assert.match(a.messages[0], /security check/);
  }
});

it("disarms the challenge before slow outbound navigation and ignores late challenge failures", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const kind of ["will-frame-navigate", "will-redirect", "popup", "request", "in-page", "document"]) {
    const a = start();
    a.view.emit("did-navigate", {}, cloud + "login", 200);
    t.mock.timers.tick(19_000);
    const url = kind === "will-redirect" ? amr + "auth/oauth2/authorize" : github + "login";
    if (kind === "popup") a.child.open({ url });
    else if (kind === "request") a.pending.webRequest.check({ resourceType: "mainFrame", url }, ({ cancel }) => assert.ok(!cancel));
    else if (kind === "in-page") a.view.emit("did-navigate-in-page", {}, cloud + "verify-email", true);
    else if (kind === "document") a.view.emit("did-navigate", {}, cloud + "verify-email", 200);
    else assert.ok(!a.blocked(kind, url));
    a.pending.webRequest.error({ resourceType: "script", error: "net::ERR_FAILED" });
    t.mock.timers.tick(25_000);
    await tick();
    assert.ok(!a.child.closed, kind);
    a.child.destroy();
    await a.attempt;
    assert.deepEqual(a.messages, []);
  }
});

it("offers a retry for a missing or failed challenge without timing out a loaded widget", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const mode of ["missing", "script", "frame", "xhr", "loaded"]) {
    const a = start();
    a.view.emit("did-navigate", {}, cloud + "login?state=" + marker, 200);
    const requests = a.pending.webRequest;
    t.mock.timers.tick(19_999);
    assert.equal(a.child.isDestroyed(), false);
    if (mode === "missing") t.mock.timers.tick(1);
    if (mode === "script") requests.error({ resourceType: "script", error: "net::ERR_FAILED" });
    if (mode === "frame") requests.completed({ resourceType: "subFrame", statusCode: 503 });
    if (mode === "xhr") requests.completed({ resourceType: "xhr", statusCode: 403 });
    if (mode === "loaded") {
      requests.completed({ resourceType: "subFrame", statusCode: 200 });
      requests.completed({ resourceType: "xhr", statusCode: 401 });
      t.mock.timers.tick(30_000);
      await tick();
      assert.ok(!a.child.isDestroyed());
      a.child.destroy();
    }
    assert.equal(await a.attempt, undefined);
    assert.equal(a.messages.length, mode === "loaded" ? 0 : 1);
    if (mode !== "loaded") assert.match(a.messages[0], /security check/);
  }
});

it("rejects missing, duplicate, unsafe or changed cookies and mismatched accounts or workspaces", async () => {
  for (const mode of ["missing", "duplicate", "insecure", "scriptable", "rotation", "account", "workspace", "signed-out"]) {
    const a = start();
    if (mode === "missing") a.cookies.length = 0;
    if (mode === "duplicate") a.cookies.push({ ...cookie, path: "/studio/auth" });
    if (mode === "insecure") a.cookies[0].secure = false;
    if (mode === "scriptable") a.cookies[0].httpOnly = false;
    if (mode === "rotation") {
      const fetch = a.pending.fetch;
      a.pending.fetch = (...args) => {
        a.cookies[0] = { ...cookie, value: "rotated" };
        return fetch(...args);
      };
    }
    if (mode === "account") a.identity.user.id = "B";
    if (mode === "workspace") a.identity.activeWorkspaceId = "other";
    if (mode === "signed-out") a.identity.authenticated = false;
    a.finish();
    assert.equal(await a.attempt, undefined, mode);
    assert.ok(a.cleared());
    assert.equal(a.messages.length, 1);
    assert.match(a.messages[0], /failed/);
  }
});

it("only commits a verified cookie to the chosen account profile", async () => {
  const a = start();
  a.finish();
  const candidate = await a.attempt;
  assert.equal(candidate?.accountId, "A");
  assert.ok(a.cleared());
  assert.equal(a.calls(), 2);
  const writes = [];
  await candidate.commit({ cookies: { async set(c) { writes.push(c); }, async flushStore() { writes.push("flush"); } } });
  assert.deepEqual(writes, [{ ...cookie, url: studio, sameSite: undefined }, "flush"]);
});

it("never forwards page logs, URL parameters, cookie values or raw errors to diagnostics", async t => {
  const output: unknown[] = [];
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    t.mock.method(console, name, (...args) => output.push(...args));
  }
  const a = start();
  assert.ok(a.blocked("console-message", marker));
  const warning = Object.assign(new Error("Failed to load URL: " + studio + "?code=" + marker), { name: "electron" });
  process.emit("warning", warning);
  assert.ok(!String(warning.stack).includes(marker));
  assert.ok(!warning.message.includes(marker));
  a.pending.fetch = async () => { throw new Error("failed ?code=" + marker); };
  a.finish();
  assert.equal(await a.attempt, undefined);
  assert.ok(!JSON.stringify(output).includes(marker));
  assert.ok(!JSON.stringify(a.messages).includes(marker));
});

it("closes a timed-out login before a single retry prompt, even when the browser dialog closes late", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let timeout = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  const a = start();
  t.mock.timers.tick(3000);
  assert.deepEqual(a.messages, []);
  timeout.abort();
  assert.equal(await a.attempt, undefined);
  assert.ok(a.child.closed);
  assert.equal(a.messages.length, 1);
  assert.match(a.messages[0], /timed out/);

  timeout = new AbortController();
  const opened = Promise.withResolvers<void>();
  shell.openExternal = async () => { opened.resolve(); };
  const closing = Promise.withResolvers<{ response: number }>();
  const prompts: string[] = [];
  dialog.showMessageBox = async (_, options) => {
    prompts.push(options.message);
    return prompts.length === 1 ? closing.promise : { response: 1 };
  };
  const attempt = requestBrowser(a.parent, false, a.controller.signal);
  await opened.promise;
  t.mock.timers.tick(3000);
  assert.equal(prompts.length, 1);
  timeout.abort();
  await tick();
  assert.equal(prompts.length, 1);
  closing.resolve({ response: 1 });
  assert.equal(await attempt, undefined);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /timed out/);
});

it("returns only verified Windows logins to their originating editor, flashing on focus denial", { timeout: 15000 }, async t => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  t.after(() => Object.defineProperty(process, "platform", platform));
  Object.defineProperty(process, "platform", { value: "win32" });
  const { get } = await import("node:http");
  for (const mode of ["normal", "minimized", "hidden", "covered", "sibling", "forged", "failed", "cancelled"]) {
    const controller = new AbortController();
    const calls: string[] = [];
    const denied = mode === "covered" || mode === "sibling";
    let focused = false, verified = false;
    let activate: (value: Buffer) => void;
    const win = Object.assign(new EventEmitter(), {
      hookWindowMessage(message, callback) { assert.equal(message, 0x001c); activate = callback; },
      isDestroyed: () => false, isMinimized: () => mode === "minimized",
      isFocused: () => focused, isVisible: () => mode !== "hidden",
      restore() { calls.push("restore"); }, show() { calls.push("show"); },
      focus() { calls.push(verified ? "focus" : "early"); focused = mode !== "sibling"; },
      flashFrame(on) { calls.push(on ? "flash" : "stop"); },
    });
    trackLoginActivation(win);
    if (mode === "covered") activate!(Buffer.alloc(4));
    const retry = Promise.withResolvers<void>();
    dialog.showMessageBox = async () => { calls.push("prompt"); retry.resolve(); return { response: 1 }; };
    session.fromPartition = () => ({
      cookies: { async get() { return [cookie]; } },
      async fetch(url) {
        assert.deepEqual(calls, []);
        if (url.endsWith("/exchange")) return Response.json({ ok: true, user: { id: "A" }, workspaceId: "W" });
        verified = mode !== "failed";
        return Response.json({ authenticated: true, user: { id: verified ? "A" : "B" }, activeWorkspaceId: "W" });
      },
      async clearData() {}, async clearAuthCache() {},
    });
    const callback = Promise.withResolvers<number>();
    shell.openExternal = async raw => {
      const start = new URL(raw);
      const target = new URL(start.searchParams.get("redirect_uri")!);
      target.searchParams.set("code", "fixture");
      target.searchParams.set("state", mode === "forged" ? "wrong" : start.searchParams.get("state")!);
      get(target, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, response => {
        response.resume();
        callback.resolve(response.statusCode!);
      }).on("error", callback.reject);
    };
    if (mode === "cancelled") controller.abort();
    const result = requestBrowser(win, false, controller.signal);
    if (mode !== "cancelled") assert.equal(await callback.promise, mode === "forged" ? 400 : 200);
    if (mode === "forged") controller.abort();
    if (mode === "failed") {
      // A background retry dialog can activate its parent all by itself.
      assert.deepEqual(calls, []);
      focused = true;
      win.emit("focus");
      await retry.promise;
    }
    const login = await result;
    if (["forged", "failed", "cancelled"].includes(mode)) {
      assert.equal(login, undefined);
      assert.deepEqual(calls, mode === "failed" ? ["prompt"] : [], mode);
      continue;
    }
    assert.equal(login.accountId, "A");
    assert.deepEqual(calls, [...(mode === "minimized" ? ["restore"] : []), "show", "focus", ...(denied ? ["flash"] : [])], mode);
    if (denied) {
      win.emit("focus");
      assert.equal(calls.at(-1), "flash");
      focused = true;
      activate!(Buffer.from([1, 0, 0, 0]));
      await tick();
      win.emit("focus");
      assert.deepEqual(calls.slice(2), ["flash", "stop"]);
    }
  }
});
