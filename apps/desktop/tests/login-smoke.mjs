import { createHash, randomBytes } from "node:crypto";
import { createServer, get } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { verifyLogin } from "../dist/login.js";

function navigate(url) {
  return new Promise((resolve, reject) => {
    get(url, { agent: false, headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, res => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    }).on("error", reject);
  });
}

export async function loginSmoke(profile, crash = false) {
  let mode, redirect, challenge, issued, used, callback;
  let exchanges = 0;
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
    if (pathname === "/studio/auth/desktop/start") {
      assert.equal(searchParams.get("code_challenge_method"), "S256");
      redirect = searchParams.get("redirect_uri");
      challenge = searchParams.get("code_challenge");
      if (mode !== "replay") issued = randomBytes(32).toString("base64url");
      const url = new URL(redirect);
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      url.searchParams.set("code", issued);
      url.searchParams.set("state", mode === "state" ? "wrong" : searchParams.get("state"));
      res.writeHead(302, { location: url.href });
      return res.end();
    }
    if (pathname === "/studio/auth/desktop/exchange") {
      exchanges++;
      if (mode === "disconnect") return req.socket.destroy();
      assert.equal(req.method, "POST");
      let text = "";
      for await (const chunk of req) text += chunk;
      const { code, codeVerifier, redirectUri } = JSON.parse(text);
      assert.equal(createHash("sha256").update(codeVerifier).digest("base64url"), challenge);
      assert.equal(redirectUri, redirect);
      if (code !== issued || code === used) {
        res.writeHead(400);
        return res.end();
      }
      used = code;
      if (mode !== "missing") {
        const value = mode === "success" ? "fixture" : "unverified";
        res.setHeader("Set-Cookie", "om_session=" + value + "; HttpOnly; Path=/studio; Max-Age=300");
      }
      if (mode === "503") res.writeHead(503);
      return res.end(JSON.stringify({ ok: true, user: { id: "A" }, workspaceId: "W" }));
    }
    assert.equal(pathname, "/studio/auth/me");
    assert.match(req.headers.cookie ?? "", /om_session=(fixture|unverified)/);
    if (mode === "crash") {
      console.log("KILL while verification is pending");
      process.kill(process.pid, "SIGKILL");
      return;
    }
    if (mode === "interrupted") return;
    res.end(JSON.stringify({
      authenticated: true, user: { id: mode === "account" ? "B" : "A" },
      activeWorkspaceId: mode === "workspace" ? "X" : "W",
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/studio/";
  try {
    for (mode of crash ? ["crash"] : ["503", "disconnect", "interrupted", "success", "replay", "state", "account", "workspace", "missing", "503", "interrupted", "timeout", "success"]) {
      const values = async () => (await profile.cookies.get({url: base, name: "om_session"})).map(c => c.value);
      const previous = await values();
      const before = exchanges;
      const attempt = verifyLogin(base, async url => {
        callback = (await navigate(url)).location;
        if (mode === "success") {
          assert.equal((await navigate(new URL("/favicon.ico", callback))).status, 404);
          assert.equal((await navigate(callback.replace("/callback?", "/?"))).status, 404);
          assert.equal((await navigate(callback + "&unexpected=1")).status, 400);
        }
        if (mode !== "timeout") await navigate(callback);
      }, AbortSignal.timeout(["timeout", "interrupted", "state"].includes(mode) ? 350 : 3000));
      if (mode === "success") await (await attempt).commit(profile);
      else await assert.rejects(attempt);
      assert.equal(exchanges - before, ["state", "timeout"].includes(mode) ? 0 : 1);
      await assert.rejects(navigate(callback), { code: "ECONNREFUSED" });
      assert.deepEqual(await values(), mode === "success" ? ["fixture"] : previous);
      console.log("PASS login", mode, "and closed callback listener");
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
