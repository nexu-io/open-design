import projectText from "./project-text.json" with { type: "json" };
import { join } from "node:path";
import { z } from "zod";
import { dialog, type BrowserWindow } from "electron";
import { deriveAccountKey, SafeJsonFile } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { studio, recentProject, type RecentProject } from "./project-route.js";

const schema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  kind: z.enum(["agent", "design", "tv"]).optional(),
  visited: z.number().int().nonnegative(),
});
const lifetime = 30 * 86400_000;

export function attachRecentProject(
  win: BrowserWindow, runtime: DesktopShellRuntime, zh: boolean, ready: () => boolean,
  navigate: (project: RecentProject) => void,
): () => Promise<void> {
  const labels = zh ? projectText.zh : projectText.en;
  const view = win.webContents;
  function account() {
    const { session, boot } = runtime.getState();
    if (!boot.safeModeActive && session.phase === "Active" && session.activeAccountId) {
      return { activeAccountId: session.activeAccountId, hydrationId: session.hydrationId };
    }
  }
  const file = (id: string) => new SafeJsonFile({
    filePath: join(runtime.dataRootDir, "recent-" + deriveAccountKey(id) + ".json"),
    schema, currentReaderVersion: 1, currentWriterVersion: 1, replaceMalformedHeader: true, lockTimeoutMs: 0,
  });
  function remember() {
    const owner = account()?.activeAccountId;
    const project = recentProject(view.getURL());
    if (!owner || !project) return;
    try { file(owner).write({ ...project, visited: Date.now() }); }
    catch { return; } // fail-open: optional history must never block editing or startup.
  }
  let pending: AbortController | undefined;
  const cancel = () => pending?.abort();
  win.on("focus", () => { if (ready()) remember(); });
  win.on("close", cancel);
  view.once("destroyed", cancel);
  view.on("did-navigate", (_, _url, status) => {
    cancel();
    if (status >= 200 && status < 300) remember();
  });
  view.on("did-navigate-in-page", (_, _url, main) => {
    if (main) { cancel(); remember(); }
  });

  return async () => {
    const current = account();
    if (pending || win.isDestroyed() || !ready()) return;
    const request = pending = new AbortController();
    const valid = () => !request.signal.aborted && !win.isDestroyed() && ready() &&
      account()?.hydrationId === current?.hydrationId && account()?.activeAccountId === current?.activeAccountId;
    function message(text: string) {
      // fail-open: the optional notification may outlive its native parent.
      if (valid()) void dialog.showMessageBox(win, { message: text }).catch(() => {});
    }
    try {
      if (!current?.activeAccountId) return message(labels.signIn);
      let saved;
      try { saved = file(current.activeAccountId).read()?.data; } catch { return message(labels.empty); }
      const age = Date.now() - (saved?.visited ?? 0);
      if (!saved || age < 0 || age >= lifetime) return message(labels.empty);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10000)]);
      async function read(path: string) {
        const result = await view.session.fetch(studio + path, {
          credentials: "include", redirect: "error", cache: "no-store", bypassCustomProtocolHandlers: true, signal,
        });
        if (!result.ok || result.redirected) throw Error("Access unavailable");
        return result.json();
      }
      const identity = await read("auth/me");
      if (!valid()) return;
      if (identity?.authenticated !== true || identity.user?.id !== current.activeAccountId) throw Error("Account changed");
      const { kind, id } = saved;
      let allowed: boolean;
      switch (kind) {
        case "agent":
          allowed = (await read("cloud-api/super-agent/chats/" + id))?.conversation?.id === id;
          break;
        case "design":
          allowed = (await read("api/design/projects/" + id))?.projectId === id;
          break;
        case "tv":
          allowed = (await read("api/opentv/projects/" + id))?.project?.id === id;
          break;
        default: {
          // Legacy files have no kind. The catalog excludes trashed projects.
          const catalog = await read("api/projects");
          allowed = Array.isArray(catalog?.projects) && catalog.projects.some((p: { id?: unknown }) => p?.id === id);
        }
      }
      if (!allowed) throw Error("Project unavailable");
      if (!valid() || signal.aborted) return;
      const active = recentProject(view.getURL());
      if (active?.id !== id || active.kind !== kind) navigate(kind ? { kind, id } : { id });
    } catch {
      message(labels.denied);
    } finally { pending = undefined; }
  };
}
