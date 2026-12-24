import { createHash, randomBytes } from "node:crypto";
import { createServer, get } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { signIn } from "../dist/login.js";

function navigate(url) {
  return new Promise((resolve, reject) => {
    get(url, { agent: false, headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, res => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    }).on("error", reject);
  });
}

export async function loginSmoke(profile) {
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
      url.searchParams.set("code", issued);
      url.searchParams.set("state", mode === "state" ? "wrong" : searchParams.get("state"));
      res.writeHead(302, { location: url.href });
      return res.end();
    }
    if (pathname === "/studio/auth/desktop/exchange") {
      exchanges++;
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
      res.setHeader("Set-Cookie", "om_session=fixture; HttpOnly; Path=/studio; Max-Age=300");
      return res.end(JSON.stringify({ ok: true, user: { id: "A" }, workspaceId: "W" }));
    }
    assert.equal(pathname, "/studio/auth/me");
    assert.match(req.headers.cookie ?? "", /om_session=fixture/);
    res.end(JSON.stringify({
      authenticated: true, user: { id: mode === "account" ? "B" : "A" },
      activeWorkspaceId: mode === "workspace" ? "X" : "W",
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port + "/studio/";
  try {
    for (mode of ["success", "replay", "state", "account", "workspace", "timeout", "success"]) {
      const before = exchanges;
      const attempt = signIn(base, profile, async url => {
        callback = (await navigate(url)).location;
        if (mode !== "timeout") await navigate(callback);
      }, AbortSignal.timeout(mode === "timeout" ? 150 : 3000));
      if (mode === "success") await attempt;
      else await assert.rejects(attempt);
      assert.equal(exchanges - before, ["state", "timeout"].includes(mode) ? 0 : 1);
      await assert.rejects(navigate(callback), { code: "ECONNREFUSED" });
      if (mode === "account" || mode === "workspace") {
        assert.equal((await profile.cookies.get({url: base, name: "om_session"})).length, 0);
      }
      console.log("PASS login", mode, "and closed callback listener");
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
