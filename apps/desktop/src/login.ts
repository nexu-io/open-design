import { displayName } from "./next-identity.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { session, type Session } from "electron";
import { z } from "zod";

const user = z.object({ id: z.string().min(1) });
const exchange = z.object({ ok: z.literal(true), user, workspaceId: z.string().min(1) });
const identity = z.object({ authenticated: z.literal(true), user, activeWorkspaceId: z.string().min(1) });
export class GatewayError extends Error {}
const failed = (): Error => new Error("Studio sign-in did not complete");

function callback(start: URL, launch: (url: string) => Promise<void>, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const state = randomBytes(32).toString("base64url");
    const server = createServer({ headersTimeout: 5000, maxHeaderSize: 8192 });
    let settled = false;
    function finish(code?: string): void {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", cancel);
      server.close();
      server.closeAllConnections();
      if (code) resolve(code);
      else reject(failed());
    }
    const cancel = (): void => finish();
    signal.addEventListener("abort", cancel, { once: true });
    server.once("error", cancel);
    server.on("connection", socket => socket.setTimeout(5000, () => socket.destroy()));
    server.on("request", (req, res) => {
      const host = new URL(start.searchParams.get("redirect_uri")!).host;
      const url = URL.parse(req.url ?? "", "http://" + host);
      if (url?.pathname !== "/callback") {
        res.writeHead(404, { Connection: "close" });
        res.end();
        return;
      }
      const returned = Buffer.from(url?.searchParams.get("state") ?? "");
      const code = url?.searchParams.get("code") ?? "";
      const valid = !settled && req.method === "GET" && req.headers.host === host &&
        req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document" &&
        req.url?.startsWith("/callback?") && !url.hash && url.searchParams.size === 2 &&
        url.searchParams.getAll("state").length === 1 &&
        url.searchParams.getAll("code").length === 1 && /^[\w-]{1,256}$/.test(code) &&
        returned.length === state.length && timingSafeEqual(returned, Buffer.from(state));
      res.writeHead(valid ? 200 : 400, {
        "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Connection": "close",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", "Content-Type": "text/plain; charset=utf-8",
      });
      res.end(valid ? `Return to ${displayName}. 请返回 ${displayName}。` : "Invalid sign-in. 登录无效。");
      if (valid) finish(code);
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string" || settled) return cancel();
      start.searchParams.set("redirect_uri", "http://127.0.0.1:" + address.port + "/callback");
      start.searchParams.set("state", state);
      launch(start.href).catch(cancel);
    });
  });
}

export interface VerifiedLogin {
  accountId: string;
  commit(profile: Session): Promise<void>;
}

export async function verifyLogin(
  base: string, launch: (url: string) => Promise<void>, signal: AbortSignal,
): Promise<VerifiedLogin> {
  const codeVerifier = randomBytes(32).toString("base64url");
  base = new URL(base).href.replace(/\/?$/, "/");
  const start = new URL("auth/desktop/start", base);
  start.searchParams.set("code_challenge", createHash("sha256").update(codeVerifier).digest("base64url"));
  start.searchParams.set("code_challenge_method", "S256");
  const code = await callback(start, launch, signal);
  const options = {
    credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  } as const;
  // No persistent state is exposed to exchange or verification responses.
  const pending = session.fromPartition("login-" + randomBytes(16).toString("hex"), { cache: false });
  try {
    const response = await pending.fetch(new URL("auth/desktop/exchange", base).href, {
      ...options, method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, codeVerifier, redirectUri: start.searchParams.get("redirect_uri") }),
    });
    if (response.status === 502) throw new GatewayError();
    if (!response.ok) throw failed();
    const expected = exchange.parse(await response.json());
    const filter = { url: base, name: "om_session" };
    const cookies = await pending.cookies.get(filter);
    const cookie = cookies[0];
    if (cookies.length !== 1 || !cookie?.value || !cookie.httpOnly) throw failed();
    const me = await pending.fetch(new URL("auth/me", base).href, options);
    if (me.status === 502) throw new GatewayError();
    if (!me.ok) throw failed();
    const actual = identity.parse(await me.json());
    if (expected.user.id !== actual.user.id || expected.workspaceId !== actual.activeWorkspaceId) throw failed();
    const verified = await pending.cookies.get(filter);
    if (verified.length !== 1 || verified[0]?.value !== cookie.value) throw failed();
    options.signal.throwIfAborted();
    return {
      accountId: actual.user.id,
      async commit(profile) {
        await profile.cookies.set({
          url: base, name: cookie.name, value: cookie.value, httpOnly: true,
          secure: !!cookie.secure, sameSite: cookie.sameSite,
          ...(cookie.path && { path: cookie.path }),
          ...(!cookie.hostOnly && cookie.domain && { domain: cookie.domain }),
          ...(cookie.expirationDate && { expirationDate: cookie.expirationDate }),
        });
        await profile.cookies.flushStore();
      },
    };
  } finally {
    await pending.clearStorageData().catch(() => undefined);
  }
}
