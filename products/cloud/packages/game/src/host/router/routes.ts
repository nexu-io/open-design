import { isInAppPath } from "@opendesignai/contracts";
import { gameBookmarkRedirect } from "../../../../../shared/spa-routes.ts";
import type { GameHost } from "../types.ts";

function objectId(path: string): string | null {
  const segment = /^\/(?:editor|play)\/([^/]+)\/?$/.exec(path)?.[1];
  if (!segment) return null;
  try {
    const id = decodeURIComponent(segment);
    return id.trim() === id && /^[\p{L}\p{M}\p{N}_~ -]+$/u.test(id) ? id : null;
  } catch {
    // fail-open: Malformed bookmark segments lead to the missing page.
    return null;
  }
}

export function knownPage(path: string) {
  return path === "/" || /^\/explore\/?$/.test(path) || objectId(path) !== null;
}

// Production Studio replaces these bookmarks before rendering (LegacyQueryRedirect).
// Resolve them against the public Game home so the mount lands on the same page.
const publicGameHome = "/studios/game";

export type LegacyGameRedirect = { route: string } | { shell: string };

export function legacyGameRedirect(path: string, search = "", hash = ""): LegacyGameRedirect | null {
  if (path === "/" || !knownPage(path)) return null;
  const target = gameBookmarkRedirect(publicGameHome + path, search, hash);
  if (!target) return null;
  if (target === publicGameHome || /^\/studios\/game[?#]/.test(target)) {
    return { route: "/" + target.slice(publicGameHome.length) };
  }
  return isInAppPath(target) ? { shell: target } : null;
}

export function gamePage(url: Pick<URL, "searchParams">, path = "/") {
  const query = url.searchParams;
  const chatId = path === "/" ? query.get("chat") || null : null;
  const requestedGameId = path === "/" ? query.get("game") || query.get("id") || null : objectId(path);
  const view = path.startsWith("/explore") ? "templates" : requestedGameId || chatId ? null : query.get("view");
  return {
    chatId,
    requestedGameId,
    requestedGamePublicationId: requestedGameId && !chatId ? query.get("templatePublicationId") || undefined : undefined,
    requestedMode: "game" as const,
    requestedModeExplicit: query.get("mode") === "game",
    isGameStudioRoute: !chatId,
    browseGameTemplates: view === "templates",
    browseGameNews: view === "news",
  };
}

export function updateGamePage(url: URL, patch: { chat?: string | null; game?: string | null }, path = "/"): string {
  const query = new URLSearchParams(url.search);
  const currentGame = gamePage(url, path).requestedGameId;
  if (patch.chat || ("game" in patch && patch.game !== currentGame) || ("chat" in patch && !patch.game)) {
    query.delete("templatePublicationId");
  }
  // Child routes ignore root-only selectors. Do not revive them on return.
  if (path !== "/" || "chat" in patch) {
    query.delete("chat");
    query.delete("game");
    query.delete("id");
    query.delete("view");
    if (patch.chat) query.set("chat", patch.chat);
  }
  if ("game" in patch) {
    query.delete("game");
    query.delete("id");
    if (patch.game) {
      query.delete("view");
      query.set("game", patch.game);
    }
  }
  return "/" + (query.size ? "?" + query : "") + url.hash;
}

export async function navigateShell(host: Pick<GameHost, "chrome" | "signal">, to: string, options?: { replace?: boolean }) {
  host.signal.throwIfAborted();
  if (!isInAppPath(to)) throw new Error("Invalid shell destination");
  const result = await host.chrome.navigate(options?.replace ? { to, replace: true } : { to });
  if (!result.ok) throw new Error("Shell navigation unavailable");
}

export function relativeGamePath(path: string, basePath: string) {
  if (basePath === "/") return path;
  if (path === basePath) return "/";
  return path.startsWith(basePath + "/") ? path.slice(basePath.length) : null;
}

// Validate the decoded segments but navigate with the original query and fragment.
export function gameRoutePath(relative: string, basePath: string): string | null {
  if (!isInAppPath(relative)) return null;
  const parts = relative.split(/[?#]/, 1)[0].split("/");
  let decoded: string[];
  try {
    decoded = parts.map(part => decodeURIComponent(part));
  } catch {
    // fail-open: Malformed input is not an application route. Leave it to the caller.
    return null;
  }
  for (const part of decoded) {
    if (part === "." || part === ".." || /[\\/%]/.test(part)) return null;
    if (Array.from(part).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return null;
  }
  const path = decoded.join("/");
  return basePath !== "/" && relativeGamePath(path, basePath) !== null ? null : path;
}

type RouteOptions = Pick<GameHost, "root" | "basePath" | "chrome" | "signal"> & {
  navigate: (relative: string, options?: { replace?: boolean }) => Promise<void>;
};

export function createGameRoute(options: RouteOptions): GameHost["route"] {
  const { root, basePath, signal } = options;
  const current = () => new URL(root.ownerDocument.location.href);
  return {
    current,
    async go(relative, config) {
      signal.throwIfAborted();
      if (gameRoutePath(relative, basePath) === null) {
        throw new Error("Invalid Game route");
      }
      await options.navigate(relative, config);
    },
    async openProject(kind, id) {
      if (!id.trim() || id === "." || id === "..") throw new Error("Missing project identifier");
      const path = kind === "design" ? "/motion/design/projects/" : "/motion/editor/";
      await navigateShell(options, path + encodeURIComponent(id));
    },
    focusRunningTask() {
      if (signal.aborted) return false;
      const status = root.querySelector('.om-sa-sidebar [data-state="running"]');
      const button = status?.closest<HTMLElement>(".om-sa-chat-row-btn");
      if (!button || !root.contains(button)) return false;
      button.scrollIntoView({ block: "center" });
      button.focus();
      return true;
    },
  };
}
