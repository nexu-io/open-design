import { gameRoutePath, relativeGamePath } from "../router/routes.ts";
import { getGameHost } from "../binding.ts";

export function getGameRoot(): ParentNode {
  return getGameHost().root;
}

export function gamePortalRoot(): HTMLElement {
  return getGameHost().portalRoot;
}

export function gameStageAnchor(): HTMLElement {
  return getGameHost().root;
}

export function focusRunningTask(): boolean {
  return getGameHost().route.focusRunningTask();
}

export function currentGameUrl(): URL {
  return getGameHost().route.current();
}

export function replaceGameUrl(url: string | URL): void {
  const { basePath, route } = getGameHost();
  const current = route.current();
  const next = new URL(url, current);
  const path = relativeGamePath(next.pathname, basePath);
  if (next.origin !== current.origin || path === null) {
    throw new Error("Game URL is outside the mounted route");
  }
  const relative = path + next.search + next.hash;
  if (gameRoutePath(relative, basePath) === null) throw new Error("Invalid Game route");
  // fail-open: A route that closes during replacement keeps its previous URL.
  void route.go(relative, { replace: true }).catch(() => undefined);
}

// Match stored Studio links and mounted gateway URLs without changing the request.
export function gameArtifactPath(pathname: string): string {
  return pathname.replace(/^(\/api)\/game(?=\/)/, "$1");
}

export function notifyGameBuild(title: string, body: string, getChatId: () => string | null): void {
  const host = getGameHost();
  if (!host.root.ownerDocument.hidden) return;
  const chatId = getChatId();
  if (!chatId) return;
  // fail-open: A missed background notice must not interrupt build completion.
  void host.notifyBuild(chatId, [title, body].filter(Boolean).join(" · ")).catch(() => false);
}
