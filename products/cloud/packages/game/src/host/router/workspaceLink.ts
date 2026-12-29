import { isInAppPath } from "@opendesignai/contracts";
import { isSpaRoutePath, mountedGameTarget } from "../../../../../shared/spa-routes.ts";
import { getGameHost } from "../binding.ts";
import { gameRoutePath, navigateShell, relativeGamePath } from "./routes.ts";

const trackingId = /^[0-9a-f-]{36}$/i;

export function resolveWorkspaceLink(href: string, currentHref: string): URL | null {
  if (href.startsWith("#") || !URL.canParse(currentHref) || !URL.canParse(href, currentHref)) return null;
  const current = new URL(currentHref);
  const target = new URL(href, current);
  if (!/^https?:$/.test(target.protocol) || target.username || target.password || target.origin !== current.origin) return null;
  const { basePath } = getGameHost();
  const relative = relativeGamePath(target.pathname, basePath);
  if (relative !== null) {
    const path = gameRoutePath(relative + target.search + target.hash, basePath);
    // Reuse the Studio extension filter even under a custom shell basename.
    if (path === null || !isSpaRoutePath("/game" + path)) return null;
  }
  if ((relative === null || basePath === "/") && !isSpaRoutePath(target.pathname) && !mountedGameTarget(target, relative)) {
    return null;
  }
  for (const key of ["embed", "sidebar", "conversation", "hostChrome"]) {
    const value = current.searchParams.get(key);
    if (value === null) target.searchParams.delete(key);
    else target.searchParams.set(key, value);
  }
  const context = current.searchParams.get("tracking_context");
  if (context && trackingId.test(context) && !trackingId.test(target.searchParams.get("tracking_context") ?? "")) {
    target.searchParams.set("tracking_context", context);
  }
  return target;
}

export async function openWorkspaceLink(target: URL) {
  const host = getGameHost();
  const { basePath, route } = host;
  const next = resolveWorkspaceLink(target.href, route.current().href);
  if (!next || !isInAppPath(next.pathname)) throw new Error("Invalid workspace link");
  const game = mountedGameTarget(next, relativeGamePath(next.pathname, basePath));
  if (game) return route.go(game.route);
  return navigateShell(host, next.pathname + next.search + next.hash);
}
