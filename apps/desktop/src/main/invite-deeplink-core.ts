// Pure core of the desktop invite hand-off — no electron import, so it is unit
// testable. The electron scheme registration lives in `invite-deeplink.ts`.

export const INVITE_DEEPLINK_SCHEME = "opendesign";
const INVITE_DEEPLINK_HOST = "workspace";
const INVITE_DEEPLINK_PATH = "/invite/continue";
const WORKSPACE_OPEN_DEEPLINK_PATH = "/open";
/** Outcome discriminator for the payload-free `workspace/open` focus hand-off. */
export const WORKSPACE_OPEN_FOCUS_REASON = "workspace_open_focus";
/** Outcome discriminator for a `workspace/open` hand-off that carried a target. */
export const WORKSPACE_OPEN_TARGET_REASON = "workspace_open_target";

/** A validated `workspace/open` target, expressed as an in-app route. */
export interface WorkspaceOpenTarget {
  projectId: string;
  conversationId: string | null;
  filePath: string | null;
  /** Renderer route, relative to the web app origin. */
  path: string;
}

/** What a `workspace/open` url asked for. */
export type WorkspaceOpenRequest =
  | { kind: "focus" }
  | { kind: "target"; projectId: string; conversationId: string | null; filePath: string | null };

interface ParsedInviteDeeplink {
  workspaceId: string;
  memberId: string;
  inviteId: string;
  nonce: string;
}

/**
 * Parse `opendesign://workspace/invite/continue?workspace_id=&member_id=&invite_id=
 * &nonce=` into its four required fields, or null if the scheme/host/path is wrong
 * or any field is missing. The desktop only forwards the nonce to the daemon, but
 * all four are validated so a malformed deeplink is rejected rather than
 * half-handled. The payload shape is fixed by the B-C invite contract; the daemon
 * and web share the same fields.
 */
function parseInviteDeeplink(url: string): ParsedInviteDeeplink | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${INVITE_DEEPLINK_SCHEME}:`) return null;
  if (parsed.host !== INVITE_DEEPLINK_HOST) return null;
  if (parsed.pathname.replace(/\/+$/, "") !== INVITE_DEEPLINK_PATH) return null;
  const q = parsed.searchParams;
  const workspaceId = q.get("workspace_id")?.trim() ?? "";
  const memberId = q.get("member_id")?.trim() ?? "";
  const inviteId = q.get("invite_id")?.trim() ?? "";
  const nonce = q.get("nonce")?.trim() ?? "";
  if (!workspaceId || !memberId || !inviteId || !nonce) return null;
  return { workspaceId, memberId, inviteId, nonce };
}

/**
 * True for `opendesign://workspace/open[?...]` — the cloud device-activation
 * page fires this after a client-originated sign-in completes in the browser,
 * to hand the user back to the desktop app. The login itself lands through the
 * daemon's `vela login` polling, so the no-parameter form only brings the client
 * back to the foreground; the optional project target is parsed separately by
 * {@link parseWorkspaceOpenRequest}.
 */
export function isWorkspaceOpenDeeplink(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === `${INVITE_DEEPLINK_SCHEME}:` &&
    parsed.host === INVITE_DEEPLINK_HOST &&
    parsed.pathname.replace(/\/+$/, "") === WORKSPACE_OPEN_DEEPLINK_PATH
  );
}

/**
 * Read an optional `project` (+ `conversation`, `file`) target off a
 * `workspace/open` url. Missing/blank params keep today's focus-only behavior.
 *
 * `file` is a path inside the project, so traversal segments are dropped rather
 * than forwarded: a deeplink is attacker-supplied input and must never steer the
 * renderer outside the project. Whether the ids exist is the daemon's call (see
 * {@link continueInviteFromUrl}); this function only parses.
 */
export function parseWorkspaceOpenRequest(url: string): WorkspaceOpenRequest | null {
  if (!isWorkspaceOpenDeeplink(url)) return null;
  const params = new URL(url).searchParams;
  const projectId = params.get("project")?.trim() ?? "";
  if (!projectId) return { kind: "focus" };
  const conversationId = params.get("conversation")?.trim() || null;
  const rawFile = params.get("file") ?? "";
  const segments = rawFile.split("/").filter((s) => s.length > 0);
  const filePath =
    segments.length > 0 && !segments.includes("..") ? segments.join("/") : null;
  return { kind: "target", projectId, conversationId, filePath };
}

/** Build the renderer route for a target, matching `apps/web/src/router.ts`. */
export function buildWorkspaceOpenPath(
  target: Pick<WorkspaceOpenTarget, "projectId" | "conversationId" | "filePath">,
): string {
  const project = encodeURIComponent(target.projectId);
  const file = target.filePath
    ? target.filePath.split("/").filter((s) => s.length > 0).map((s) => encodeURIComponent(s)).join("/")
    : null;
  if (target.conversationId) {
    const base = `/projects/${project}/conversations/${encodeURIComponent(target.conversationId)}`;
    return file ? `${base}/files/${file}` : base;
  }
  return file ? `/projects/${project}/files/${file}` : `/projects/${project}`;
}

/** How this process may claim the `opendesign://` scheme with the OS, if at all. */
export type ProtocolClientRegistration =
  | { register: false }
  /** `clientPath` is the executable to register, or null to register this process. */
  | { register: true; clientPath: string | null };

/**
 * Only a packaged install may claim `opendesign://` with the OS.
 *
 * A source/dev run is hosted by the shared `electron` binary from
 * `node_modules`, so claiming the scheme there points the OS at that binary —
 * `com.github.electron` in macOS LaunchServices, a throwaway `electron.exe` in
 * the Windows registry — for every channel at once. The cloud authorization
 * page's `opendesign://workspace/open` hand-off then launches a bare Electron
 * welcome window from a checkout that may not even exist any more, instead of
 * focusing the installed app (OPEND-2352).
 *
 * Packaged builds already declare the scheme statically (Info.plist
 * `CFBundleURLTypes` on macOS, `Software\Classes\opendesign` from the Windows
 * installer) and re-assert it on every start, which is also what takes a
 * handler back from a dev run that poisoned it before this fix shipped.
 */
export function planProtocolClientRegistration(input: {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  protocolClientPath?: string | null;
}): ProtocolClientRegistration {
  if (!input.isPackaged) return { register: false };
  // Windows registers a stable installed launcher rather than the versioned
  // payload executable, which an update can delete; see `protocolClientPath`.
  const clientPath = input.platform === "win32" ? input.protocolClientPath ?? null : null;
  return { clientPath, register: true };
}

export interface InviteDeeplinkDeps {
  /** Resolve the running daemon's base URL; rejects when it is not up yet. */
  resolveDaemonBaseUrl: () => Promise<string>;
  /** Injectable for tests. */
  fetch?: typeof fetch;
  /** Bring the app to the foreground after a successful hand-off. */
  focus?: () => void;
  /**
   * Hand a validated in-app route to the renderer, which owns the actual
   * navigation (routing, history, guards). Absent on hosts that cannot navigate.
   */
  navigate?: (path: string) => void;
  /** Fired with the resolved workspace context on success (e.g. to nudge the web). */
  onActivated?: (context: unknown) => void;
  /** Reports completed handling without exposing the deeplink URL. */
  onCompleted?: (outcome: { ok: boolean; reason?: string; status?: number }) => void;
  /**
   * Stable installed executable used for OS protocol registration on Windows.
   * Packaged payload executables are versioned and may be deleted after an
   * update, so registering process.execPath would strand future deeplinks.
   */
  protocolClientPath?: string | null;
}

type ContinueInvite = (
  url: string,
  deps: InviteDeeplinkDeps,
) => Promise<{ ok: boolean; reason?: string; status?: number }>;

/**
 * Queue OS deeplinks that arrive before the desktop runtime can resolve the
 * daemon URL. macOS can deliver `open-url` during cold start, before the app has
 * finished constructing the daemon/web bridge; dropping that URL would strand
 * the accepted invite on the cloud success page.
 */
export function createInviteDeeplinkDispatcher(
  continueInvite: ContinueInvite = continueInviteFromUrl,
) {
  let deps: InviteDeeplinkDeps | null = null;
  const pending: string[] = [];

  const dispatch = (url: string | null) => {
    if (!url) return;
    if (!deps) {
      pending.push(url);
      return;
    }
    void continueInvite(url, deps);
  };

  return {
    dispatch,
    setDeps(nextDeps: InviteDeeplinkDeps) {
      deps = nextDeps;
      const queued = pending.splice(0);
      for (const url of queued) dispatch(url);
    },
    pendingCount() {
      return pending.length;
    },
  };
}

/** Extract an `opendesign://` url from a process argv list, if present. */
export function findDeeplinkArg(argv: readonly string[]): string | null {
  return argv.find((arg) => arg.startsWith(`${INVITE_DEEPLINK_SCHEME}://`)) ?? null;
}

/**
 * Parse an invite deeplink and consume it via the daemon. Returns the outcome (or
 * a reason it did nothing) and never throws, so the app's url handlers stay safe.
 */
export async function continueInviteFromUrl(
  url: string,
  deps: InviteDeeplinkDeps,
): Promise<{ ok: boolean; reason?: string; status?: number }> {
  if (isWorkspaceOpenDeeplink(url)) {
    const request = parseWorkspaceOpenRequest(url);
    if (!request || request.kind === "focus") {
      // The focus dep touches runtime/window state that may be mid-teardown; a
      // throw here must not escape into the OS url handler (this function's
      // documented no-throw contract) and must still report completion.
      try {
        deps.focus?.();
      } catch {
        return completeInvite(deps, { ok: false, reason: "focus_failed" });
      }
      // Carries its own reason so the completion log (and any future consumer)
      // can tell a payload-free focus hand-off apart from a real invite
      // continuation, which is the only other `ok: true` outcome here.
      return completeInvite(deps, { ok: true, reason: WORKSPACE_OPEN_FOCUS_REASON });
    }
    return continueWorkspaceOpen(request, deps);
  }
  const parsed = parseInviteDeeplink(url);
  if (!parsed) return completeInvite(deps, { ok: false, reason: "not_an_invite_deeplink" });
  let baseUrl: string;
  try {
    baseUrl = await deps.resolveDaemonBaseUrl();
  } catch {
    return completeInvite(deps, { ok: false, reason: "daemon_unavailable" });
  }
  const fetchImpl = deps.fetch ?? fetch;
  try {
    const response = await fetchImpl(new URL("/api/workspace/invite/continue", baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nonce: parsed.nonce }),
    });
    if (!response.ok) return completeInvite(deps, { ok: false, reason: "consume_failed", status: response.status });
    const body = (await response.json()) as { context?: unknown };
    deps.onActivated?.(body.context ?? null);
    deps.focus?.();
    return completeInvite(deps, { ok: true });
  } catch {
    // The web success page keeps a retry-open affordance, so a transient failure
    // here is recoverable — never throw into the app's url handlers.
    return completeInvite(deps, { ok: false, reason: "unreachable" });
  }
}

/**
 * Resolve a target-carrying `workspace/open` against the daemon and hand the
 * resulting route to the renderer. The daemon stays the authority on whether a
 * project is visible here: an unreadable project falls back to the project list
 * instead of a route that would render its not-found state. A conversation that
 * no longer resolves is dropped so the route lands on the project's own default;
 * a failed conversation lookup leaves the hint in place because the web route
 * already falls back when the id is gone.
 *
 * No focus/navigation call may escape into the OS url handler, so every branch
 * settles through {@link completeInvite}.
 */
async function continueWorkspaceOpen(
  request: Extract<WorkspaceOpenRequest, { kind: "target" }>,
  deps: InviteDeeplinkDeps,
): Promise<{ ok: boolean; reason?: string; status?: number }> {
  const fail = (reason: string, status?: number): { ok: boolean; reason?: string; status?: number } => {
    try {
      deps.focus?.();
    } catch {
      return completeInvite(deps, { ok: false, reason: "focus_failed" });
    }
    return completeInvite(deps, { ok: false, reason, ...(status == null ? {} : { status }) });
  };
  let baseUrl: string;
  try {
    baseUrl = await deps.resolveDaemonBaseUrl();
  } catch {
    return fail("daemon_unavailable");
  }
  const fetchImpl = deps.fetch ?? fetch;
  try {
    const project = await fetchImpl(
      new URL(`/api/projects/${encodeURIComponent(request.projectId)}`, baseUrl),
    );
    if (!project.ok) {
      // The cloud page that emitted the link is the only other holder of a
      // project id; a non-ok read means this install cannot open it. Send the
      // user to the project list rather than a dead project route.
      deps.navigate?.("/projects");
      return fail("project_not_found", project.status);
    }
    let conversationId = request.conversationId;
    if (conversationId) {
      const conversations = await fetchImpl(
        new URL(
          `/api/projects/${encodeURIComponent(request.projectId)}/conversations`,
          baseUrl,
        ),
      );
      if (conversations.ok) {
        const body = (await conversations.json()) as {
          conversations?: Array<{ id?: unknown }>;
        };
        const ids = new Set(
          (body.conversations ?? [])
            .map((conversation) => conversation?.id)
            .filter((id): id is string => typeof id === "string"),
        );
        if (!ids.has(conversationId)) conversationId = null;
      }
    }
    const target: WorkspaceOpenTarget = {
      projectId: request.projectId,
      conversationId,
      filePath: request.filePath,
      path: buildWorkspaceOpenPath({
        projectId: request.projectId,
        conversationId,
        filePath: request.filePath,
      }),
    };
    deps.navigate?.(target.path);
    try {
      deps.focus?.();
    } catch {
      return completeInvite(deps, { ok: false, reason: "focus_failed" });
    }
    return completeInvite(deps, { ok: true, reason: WORKSPACE_OPEN_TARGET_REASON });
  } catch {
    return fail("unreachable");
  }
}

function completeInvite(
  deps: InviteDeeplinkDeps,
  outcome: { ok: boolean; reason?: string; status?: number },
): { ok: boolean; reason?: string; status?: number } {
  try {
    deps.onCompleted?.(outcome);
  } catch {
    // Completion reporting is observational and must not break OS URL handling.
  }
  return outcome;
}
