import { displayName } from "./next-identity.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { session, type BrowserWindow, type Session } from "electron";
import { GatewayError, signInWindow } from "./login-window.js";
import { z } from "zod";

const user = z.object({ id: z.string().min(1) });
const exchange = z.object({ ok: z.literal(true), user, workspaceId: z.string().min(1) });
const identity = z.object({ authenticated: z.literal(true), user, activeWorkspaceId: z.string().min(1) });
export { GatewayError } from "./login-window.js";
const failed = (): Error => new Error("Studio sign-in did not complete");

interface Callback {
  code: string;
  complete(success: boolean): void;
}

function callback(start: URL, launch: (url: string) => Promise<void>, signal: AbortSignal): Promise<Callback> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const state = randomBytes(32).toString("base64url");
    const server = createServer({ headersTimeout: 5000, maxHeaderSize: 8192 });
    let settled = false;
    function finish(result?: Callback): void {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", cancel);
      server.close();
      if (result) resolve(result);
      else {
        server.closeAllConnections();
        reject(failed());
      }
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
      const nonce = randomBytes(18).toString("base64");
      function respond(success: boolean): void {
        res.writeHead(success ? 200 : 400, {
          "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Connection": "close",
          "Content-Security-Policy": `default-src 'none'; frame-ancestors 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
          "Content-Type": "text/html; charset=utf-8",
        });
        res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${displayName}</title>
<script nonce="${nonce}">history.replaceState(null, "", "/callback")</script>
<style nonce="${nonce}">body{display:grid;place-content:center;min-height:100vh;margin:0;font:16px/1.6 system-ui;text-align:center;color:#263045}h1{font-size:22px}p{margin:0;color:#53617a}</style>
<h1>${success ? "已登录，可以关闭此页，回到 " : "登录未完成，请回到 "}${displayName}。</h1>
<p lang="en">${success ? "You’re signed in. Close this tab and return to " : "Sign-in incomplete. Return to "}${displayName}.</p></html>`);
      }
      if (!valid) return respond(false);
      // Release the listener immediately. Report success only after exchange and verification.
      req.socket.setTimeout(0);
      finish({ code, complete: respond });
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

type Launch = ((url: string) => Promise<void>) | { parent: BrowserWindow; zh: boolean };

export async function verifyLogin(
  base: string, launch: Launch, signal: AbortSignal, switchAccount = false, onReturn?: () => void,
): Promise<VerifiedLogin> {
  signal.throwIfAborted();
  base = new URL(base).href.replace(/\/?$/, "/");
  const pending = session.fromPartition("login-" + randomBytes(16).toString("hex"), { cache: false });
  let returned: Callback | undefined;
  try {
    const browser = typeof launch === "function";
    async function readCookie(): Promise<Electron.Cookie> {
      // Reject shadow cookies, including a narrower Path=/studio/auth that
      // could authenticate /me as a different user from the editor.
      const cookies = await pending.cookies.get({ url: new URL("auth/me", base).href, name: "om_session" });
      const cookie = cookies[0];
      if (cookies.length !== 1 || !cookie?.value || !cookie.httpOnly || (!browser && !cookie.secure) ||
          !new URL(base).pathname.startsWith(cookie.path ?? "/")) throw failed();
      return cookie;
    }
    let handoff, landed;
    if (browser) {
      const codeVerifier = randomBytes(32).toString("base64url");
      const start = new URL("auth/desktop/start", base);
      start.searchParams.set("code_challenge", createHash("sha256").update(codeVerifier).digest("base64url"));
      start.searchParams.set("code_challenge_method", "S256");
      if (switchAccount) start.searchParams.set("switch", "1");
      returned = await callback(start, launch, signal);
      onReturn?.();
      handoff = { code: returned.code, codeVerifier, redirectUri: start.searchParams.get("redirect_uri") };
    } else {
      landed = await signInWindow(launch.parent, launch.zh, pending, signal, readCookie);
    }
    signal.throwIfAborted();
    const options = {
      credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    } as const;
    async function request(path: string, body?: string): Promise<unknown> {
      const response = await pending.fetch(new URL(path, base).href, {
        ...options, ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body }),
      });
      if (response.status === 502) throw new GatewayError();
      if (!response.ok) throw failed();
      return response.json();
    }
    const exchanged = handoff && exchange.parse(await request("auth/desktop/exchange", JSON.stringify(handoff)));
    const cookie = landed ?? await readCookie();
    // In-window OAuth has no desktop exchange. Pin its first authenticated
    // identity and require the same user and workspace on confirmation.
    const expected = exchanged ?? identity.parse(await request("auth/me"));
    const actual = identity.parse(await request("auth/me"));
    const workspace = "workspaceId" in expected ? expected.workspaceId : expected.activeWorkspaceId;
    if (expected.user.id !== actual.user.id || workspace !== actual.activeWorkspaceId) throw failed();
    if ((await readCookie()).value !== cookie.value) throw failed();
    options.signal.throwIfAborted();
    returned?.complete(true);
    returned = undefined;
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
    returned?.complete(false);
    await Promise.allSettled([
      pending.clearAuthCache(),
      pending.clearData().catch(() => pending.clearStorageData()),
    ]);
  }
}
