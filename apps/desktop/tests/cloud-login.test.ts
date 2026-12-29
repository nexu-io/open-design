import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { get } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { initializeCloud, readCloud, studio } from "../dist/cloud.js";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "electron") return {
      url: "data:text/javascript,export const session = {}, dialog = {}, BrowserWindow = {};",
      shortCircuit: true,
    };
    return next(name, context);
  },
});
const { session } = await import("electron");
const { verifyLogin } = await import("../dist/login.js");
hooks.deregister();

for (const id of ["production", "test", "staging", "local"] as const) {
  it("keeps browser login, exchange and identity verification scoped to " + id, async t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "login-cloud-")));
    t.after(() => {
      initializeCloud(root, true);
      rmSync(root, { recursive: true, force: true });
    });
    readCloud(root, false).save!(id);
    initializeCloud(root, false);
    const requests: string[] = [];
    const writes: string[] = [];
    const access = {
      cookies: { async get(filter) {
        assert.equal(id, "test");
        assert.deepEqual(filter, { url: studio, name: "CF_Authorization" });
        return [{ name: filter.name, value: "fixture", secure: true, httpOnly: true }];
      } },
    };
    session.fromPartition = () => ({
      cookies: {
        async get() { return [{ name: "om_session", value: "fixture", httpOnly: true, secure: true, path: "/" }]; },
        async set({ name, url }) { assert.equal(url, studio); writes.push(name); },
      },
      async fetch(url, options) {
        assert.equal(options.redirect, "error");
        requests.push(url);
        const user = { id: "fixture" };
        return Response.json(url.endsWith("/exchange") ? { ok: true, user, workspaceId: "w" } :
          { authenticated: true, user, activeWorkspaceId: "w" });
      },
      async clearData() {}, async clearAuthCache() {},
    });
    const signal = AbortSignal.timeout(5000);
    if (id === "local") {
      await assert.rejects(verifyLogin(studio, assert.fail, signal));
      assert.deepEqual(requests, []);
      return;
    }
    if (id !== "production") await assert.rejects(verifyLogin("https://open-design.ai/studio/", assert.fail, signal));
    const result = await verifyLogin(studio, async raw => {
      const start = new URL(raw);
      requests.push(start.origin + start.pathname);
      const redirect = new URL(start.searchParams.get("redirect_uri")!);
      redirect.searchParams.set("state", start.searchParams.get("state")!);
      redirect.searchParams.set("code", "fixture");
      await new Promise<void>((resolve, reject) => {
        get(redirect, { headers: { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" } },
          response => { response.resume(); response.on("end", resolve); }).on("error", reject);
      });
    }, signal, false, undefined, access);
    assert.deepEqual(requests, ["auth/desktop/start", "auth/desktop/exchange", "auth/me"].map(path => studio + path));
    await result.commit({ cookies: {
      async set({ name, url }) { assert.equal(url, studio); writes.push(name); },
      async flushStore() {},
    } });
    assert.deepEqual(writes, id === "test" ? ["CF_Authorization", "CF_Authorization", "om_session"] : ["om_session"]);
  });
}
