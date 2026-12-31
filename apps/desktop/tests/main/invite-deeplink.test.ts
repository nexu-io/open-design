import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  buildWorkspaceOpenPath,
  continueInviteFromUrl,
  createInviteDeeplinkDispatcher,
  findDeeplinkArg,
  parseWorkspaceOpenRequest,
  WORKSPACE_OPEN_FOCUS_REASON,
  WORKSPACE_OPEN_TARGET_REASON,
} from "../../src/main/invite-deeplink-core.js";

const VALID =
  "opendesign://workspace/invite/continue?workspace_id=ws-1&member_id=wm-1&invite_id=inv-1&nonce=n-1";

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

/** Route fetches by path so a test can assert exactly which daemon reads ran. */
function routedFetch(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    const handler = routes[path];
    if (!handler) throw new Error(`unexpected daemon read: ${path}`);
    return await handler();
  }) as unknown as typeof fetch;
  return { calls, impl };
}

describe("findDeeplinkArg", () => {
  it("finds the opendesign url in an argv list", () => {
    expect(findDeeplinkArg(["/path/to/app", VALID])).toBe(VALID);
    expect(findDeeplinkArg(["/path/to/app", "--some-flag"])).toBeNull();
  });
});

describe("continueInviteFromUrl", () => {
  it("POSTs the nonce to the daemon and focuses on success", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(200, { context: { workspaceMemberId: "wm-1" } }),
    ) as unknown as typeof fetch;
    const focus = vi.fn();
    const onActivated = vi.fn();
    const onCompleted = vi.fn();
    const out = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
      focus,
      onActivated,
      onCompleted,
    });
    expect(out).toEqual({ ok: true });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:17456/api/workspace/invite/continue");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ nonce: "n-1" });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(onActivated).toHaveBeenCalledWith({ workspaceMemberId: "wm-1" });
    expect(onCompleted).toHaveBeenCalledWith({ ok: true });
  });

  it("focuses without any daemon call for the workspace/open hand-off deeplink", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const focus = vi.fn();
    const onCompleted = vi.fn();
    const out = await continueInviteFromUrl("opendesign://workspace/open", {
      resolveDaemonBaseUrl: async () => "http://x",
      fetch: fetchImpl,
      focus,
      onCompleted,
    });
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_FOCUS_REASON });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledWith({ ok: true, reason: WORKSPACE_OPEN_FOCUS_REASON });
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("settles with a structured failure when the focus dep throws (no-throw contract)", async () => {
    const onCompleted = vi.fn();
    const out = await continueInviteFromUrl("opendesign://workspace/open", {
      resolveDaemonBaseUrl: async () => "http://x",
      focus: () => {
        throw new Error("window torn down");
      },
      onCompleted,
    });
    expect(out).toEqual({ ok: false, reason: "focus_failed" });
    expect(onCompleted).toHaveBeenCalledWith({ ok: false, reason: "focus_failed" });
  });

  it("accepts workspace/open with query params and trailing slash", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const focus = vi.fn();
    const out = await continueInviteFromUrl(
      "opendesign://workspace/open/?source=cli_activate",
      { resolveDaemonBaseUrl: async () => "http://x", fetch: fetchImpl, focus },
    );
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_FOCUS_REASON });
    expect(focus).toHaveBeenCalledTimes(1);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  // Any web page can fire the `opendesign://` scheme, so pin where the focus
  // match stops: a loosened matcher (e.g. `pathname.startsWith("/open")`) must
  // not silently turn neighbouring urls into a foreground grab.
  it.each([
    "opendesign://workspace/openx",
    "opendesign://workspace/open/extra",
    "opendesign://other/open",
    "opendesign://workspace/OPEN",
    "opendesign://Workspace/open",
  ])("does not focus for %s", async (url) => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const focus = vi.fn();
    const out = await continueInviteFromUrl(url, {
      resolveDaemonBaseUrl: async () => "http://x",
      fetch: fetchImpl,
      focus,
    });
    expect(out).toEqual({ ok: false, reason: "not_an_invite_deeplink" });
    expect(focus).not.toHaveBeenCalled();
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("ignores a url that is not an invite deeplink (no daemon call)", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const out = await continueInviteFromUrl("opendesign://something/else", {
      resolveDaemonBaseUrl: async () => "http://x",
      fetch: fetchImpl,
    });
    expect(out).toEqual({ ok: false, reason: "not_an_invite_deeplink" });
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("reports daemon_unavailable when the base url rejects", async () => {
    const out = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => {
        throw new Error("daemon URL is unavailable");
      },
    });
    expect(out).toEqual({ ok: false, reason: "daemon_unavailable" });
  });

  it("reports consume_failed on a non-ok daemon response and unreachable on a throw", async () => {
    const failed = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://x",
      fetch: (async () => jsonResponse(409, { error: "continuation_409" })) as unknown as typeof fetch,
    });
    expect(failed).toEqual({ ok: false, reason: "consume_failed", status: 409 });

    const broken = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://x",
      fetch: (async () => {
        throw new Error("down");
      }) as unknown as typeof fetch,
    });
    expect(broken).toEqual({ ok: false, reason: "unreachable" });
  });
});

describe("createInviteDeeplinkDispatcher", () => {
  it("queues cold-start deeplinks until daemon deps are registered", () => {
    const continueInvite = vi.fn(async () => ({ ok: true }));
    const dispatcher = createInviteDeeplinkDispatcher(continueInvite);
    const deps = {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
    };

    dispatcher.dispatch(VALID);

    expect(dispatcher.pendingCount()).toBe(1);
    expect(continueInvite).not.toHaveBeenCalled();

    dispatcher.setDeps(deps);

    expect(dispatcher.pendingCount()).toBe(0);
    expect(continueInvite).toHaveBeenCalledWith(VALID, deps);
  });

  it("drains a cold-start deeplink through the real daemon HTTP boundary and activates its membership", async () => {
    let receivedNonce: string | null = null;
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { nonce?: string };
        receivedNonce = body.nonce ?? null;
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ context: { workspaceMemberId: "wm-1" } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("invite continuation server did not expose a TCP port");
    }

    try {
      const focus = vi.fn();
      let resolveActivated!: (value: { workspaceMemberId: string }) => void;
      const activated = new Promise<{ workspaceMemberId: string }>((resolve) => {
        resolveActivated = resolve;
      });
      const dispatcher = createInviteDeeplinkDispatcher(continueInviteFromUrl);

      dispatcher.dispatch(VALID);
      expect(dispatcher.pendingCount()).toBe(1);
      dispatcher.setDeps({
        resolveDaemonBaseUrl: async () => `http://127.0.0.1:${address.port}`,
        focus,
        onActivated: (context) => {
          resolveActivated(context as { workspaceMemberId: string });
        },
      });

      await expect(activated).resolves.toEqual({ workspaceMemberId: "wm-1" });
      expect(receivedNonce).toBe("n-1");
      expect(focus).toHaveBeenCalledTimes(1);
      expect(dispatcher.pendingCount()).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("parseWorkspaceOpenRequest", () => {
  it("keeps the no-parameter form focus-only", () => {
    expect(parseWorkspaceOpenRequest("opendesign://workspace/open")).toEqual({ kind: "focus" });
    expect(parseWorkspaceOpenRequest("opendesign://workspace/open?project=%20")).toEqual({ kind: "focus" });
  });

  it("reads project, conversation, and file", () => {
    expect(
      parseWorkspaceOpenRequest(
        "opendesign://workspace/open?project=p1&conversation=c1&file=src/index.tsx",
      ),
    ).toEqual({ kind: "target", projectId: "p1", conversationId: "c1", filePath: "src/index.tsx" });
    expect(
      parseWorkspaceOpenRequest("opendesign://workspace/open?project=p1&conversation=&file="),
    ).toEqual({ kind: "target", projectId: "p1", conversationId: null, filePath: null });
  });

  // The file param rides an attacker-supplied url straight into a route, so a
  // traversal segment must be dropped, never forwarded to the renderer.
  it("drops traversal file paths", () => {
    expect(
      parseWorkspaceOpenRequest("opendesign://workspace/open?project=p1&file=../../etc/passwd"),
    ).toEqual({ kind: "target", projectId: "p1", conversationId: null, filePath: null });
    expect(
      parseWorkspaceOpenRequest("opendesign://workspace/open?project=p1&file=/src//a.ts"),
    ).toEqual({ kind: "target", projectId: "p1", conversationId: null, filePath: "src/a.ts" });
  });

  it("ignores any other opendesign deeplink", () => {
    expect(parseWorkspaceOpenRequest("opendesign://workspace/invite/continue?project=p1")).toBeNull();
    expect(parseWorkspaceOpenRequest("https://example.com/open?project=p1")).toBeNull();
  });
});

describe("buildWorkspaceOpenPath", () => {
  it("mirrors the web router's project routes and encodes once", () => {
    expect(buildWorkspaceOpenPath({ projectId: "p 1", conversationId: null, filePath: null })).toBe(
      "/projects/p%201",
    );
    expect(buildWorkspaceOpenPath({ projectId: "p1", conversationId: "c/1", filePath: null })).toBe(
      "/projects/p1/conversations/c%2F1",
    );
    expect(
      buildWorkspaceOpenPath({ projectId: "p1", conversationId: "c1", filePath: "a b/c.tsx" }),
    ).toBe("/projects/p1/conversations/c1/files/a%20b/c.tsx");
    expect(buildWorkspaceOpenPath({ projectId: "p1", conversationId: null, filePath: "a.ts" })).toBe(
      "/projects/p1/files/a.ts",
    );
  });
});

describe("continueInviteFromUrl workspace/open targets", () => {
  const OPEN = "opendesign://workspace/open";
  const baseDeps = {
    resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
  };

  it("validates the project, hands the route to the renderer, then focuses", async () => {
    const { calls, impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
      "/api/projects/p1/conversations": () =>
        jsonResponse(200, { conversations: [{ id: "c1" }] }),
    });
    const navigate = vi.fn();
    const focus = vi.fn();
    const onCompleted = vi.fn();
    const out = await continueInviteFromUrl(
      `${OPEN}?project=p1&conversation=c1&file=src/a.tsx`,
      { ...baseDeps, fetch: impl, navigate, focus, onCompleted },
    );
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
    expect(calls).toEqual(["/api/projects/p1", "/api/projects/p1/conversations"]);
    expect(navigate).toHaveBeenCalledWith("/projects/p1/conversations/c1/files/src/a.tsx");
    expect(focus).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledWith({ ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
  });

  it("does not read conversations when the link omitted one", async () => {
    const { calls, impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
    });
    const navigate = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=p1`, {
      ...baseDeps,
      fetch: impl,
      navigate,
    });
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
    expect(calls).toEqual(["/api/projects/p1"]);
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("falls back to the project list when the daemon cannot read the project", async () => {
    const { impl } = routedFetch({
      "/api/projects/missing": () => jsonResponse(404, { error: "PROJECT_NOT_FOUND" }),
    });
    const navigate = vi.fn();
    const focus = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=missing`, {
      ...baseDeps,
      fetch: impl,
      navigate,
      focus,
    });
    expect(out).toEqual({ ok: false, reason: "project_not_found", status: 404 });
    expect(navigate).toHaveBeenCalledWith("/projects");
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("drops a conversation that no longer belongs to the project", async () => {
    const { impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
      "/api/projects/p1/conversations": () => jsonResponse(200, { conversations: [{ id: "c2" }] }),
    });
    const navigate = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=p1&conversation=gone`, {
      ...baseDeps,
      fetch: impl,
      navigate,
    });
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("keeps the conversation hint when the lookup itself fails", async () => {
    const { impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
      "/api/projects/p1/conversations": () => jsonResponse(503, { error: "busy" }),
    });
    const navigate = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=p1&conversation=c1`, {
      ...baseDeps,
      fetch: impl,
      navigate,
    });
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
    // The web route falls back to its own default when an id no longer resolves.
    expect(navigate).toHaveBeenCalledWith("/projects/p1/conversations/c1");
  });

  it("focuses without navigating when the daemon is not reachable", async () => {
    const navigate = vi.fn();
    const focus = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=p1`, {
      resolveDaemonBaseUrl: async () => {
        throw new Error("daemon URL is unavailable");
      },
      navigate,
      focus,
    });
    expect(out).toEqual({ ok: false, reason: "daemon_unavailable" });
    expect(navigate).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(1);

    const broken = await continueInviteFromUrl(`${OPEN}?project=p1`, {
      ...baseDeps,
      fetch: (async () => {
        throw new Error("down");
      }) as unknown as typeof fetch,
      navigate,
      focus,
    });
    expect(broken).toEqual({ ok: false, reason: "unreachable" });
    expect(navigate).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("never forwards a traversal file path", async () => {
    const { impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
    });
    const navigate = vi.fn();
    await continueInviteFromUrl(`${OPEN}?project=p1&file=..%2F..%2Fetc%2Fpasswd`, {
      ...baseDeps,
      fetch: impl,
      navigate,
    });
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("does not call the daemon or navigate for the payload-free form", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const navigate = vi.fn();
    const focus = vi.fn();
    const out = await continueInviteFromUrl(OPEN, {
      ...baseDeps,
      fetch: fetchImpl,
      navigate,
      focus,
    });
    expect(out).toEqual({ ok: true, reason: WORKSPACE_OPEN_FOCUS_REASON });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("reports focus_failed after handing the route over (no-throw contract)", async () => {
    const { impl } = routedFetch({
      "/api/projects/p1": () => jsonResponse(200, { project: { id: "p1" } }),
    });
    const navigate = vi.fn();
    const out = await continueInviteFromUrl(`${OPEN}?project=p1`, {
      ...baseDeps,
      fetch: impl,
      navigate,
      focus: () => {
        throw new Error("window torn down");
      },
    });
    expect(out).toEqual({ ok: false, reason: "focus_failed" });
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });
});
