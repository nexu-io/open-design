import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export class BrowserWindow extends EventEmitter {
    static instances = [];
    constructor(options) {
      super();
      this.options = options;
      this.urls = [];
      this.webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler: fn => { this.openHandler = fn; },
      });
      BrowserWindow.instances.push(this);
    }
    async loadURL(url) { this.urls.push(url); }
    isDestroyed() { return Boolean(this.closed); }
    close() { this.closed = true; this.emit("closed"); }
  }
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { BrowserWindow } = await import(native);
const { openInClientOAuthWindow } = await import("../dist/local-agent-oauth-window.js");
hooks.deregister();

it("OAuth completion never copies production session cookies to a loopback dev origin", () => {
  let cookieReads = 0;
  let cookieWrites = 0;
  const productionCookies = [{ name: "om_session", value: "production-secret", path: "/", secure: true, httpOnly: true }];
  const profileSession = {
    cookies: {
      async get() {
        cookieReads += 1;
        return productionCookies;
      },
      async set() {
        cookieWrites += 1;
      },
    },
  };
  const parent = {
    isDestroyed: () => false,
    webContents: { getURL: () => "http://127.0.0.1:5173/explore" },
  };
  let cancelled: string | undefined;
  let fallbackCalls = 0;
  const controller = new AbortController();
  openInClientOAuthWindow({
    parent: parent as never,
    profileSession: profileSession as never,
    zh: false,
    allowStagingHost: true,
    request: {
      url: "https://apps.open-design.ai/auth/authorize?state=dev-test",
      redirectUri: "https://apps.open-design.ai/auth/callback",
      signal: controller.signal,
      cancel: reason => { cancelled = reason; },
      fallbackToSystemBrowser: async () => { fallbackCalls += 1; },
    },
  });

  const authWin = (BrowserWindow as unknown as { instances: Array<{ webContents: EventEmitter; options: { webPreferences: { session: unknown } }; close: () => void }> }).instances.at(-1);
  assert.ok(authWin, "expected the OAuth window to be created");
  assert.equal(authWin.options.webPreferences.session, profileSession);
  authWin.webContents.emit("did-navigate", {}, "https://apps.open-design.ai/auth/callback?code=ok");
  // Production cookies stay on their issuing origin; dev sign-in uses the separate
  // loopback handoff exchange instead of mirroring them into the HTTP dev proxy jar.
  assert.equal(cookieReads, 0);
  assert.equal(cookieWrites, 0);
  assert.equal(cancelled, undefined);
  assert.equal(fallbackCalls, 0);
  authWin.close();
});
