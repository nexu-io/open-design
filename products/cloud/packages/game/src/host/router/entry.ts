import { BILLING_RETURN_MARKER } from "../../../../../shared/billing-return-page.ts";
import { gameBookmarkRedirect } from "../../../../../shared/spa-routes.ts";
import { findTechniqueStudio } from "../../../../../shared/studio-catalog.ts";
import { knownPage, relativeGamePath } from "./routes.ts";

const home = "/studios/game";

export function prepareGameEntry({ location, history }: Pick<Window, "location" | "history">, basePath: string) {
  const url = new URL(location.href);
  const path = relativeGamePath(url.pathname, basePath);
  if (!path || !knownPage(path)) return {};
  if (path === "/") {
    const bookmark = gameBookmarkRedirect(home, url.search, url.hash);
    if (bookmark) url.search = new URL(bookmark, url).search;
    const query = url.searchParams;
    const scene = findTechniqueStudio("game")?.scenes.find(id => id === query.get("scene"));
    // Leave the billing marker for the destination document to consume.
    if (query.get("templates") === "1") {
      query.delete("templates");
      return { redirect: "/templates" + url.search + url.hash };
    }
    if (scene) {
      query.delete("scene");
      return { redirect: home + "/" + scene + url.search + url.hash };
    }
  }
  const billingReturn = url.searchParams.get(BILLING_RETURN_MARKER) === "1";
  if (billingReturn) url.searchParams.delete(BILLING_RETURN_MARKER);
  if (url.href !== location.href) history.replaceState(history.state, "", url.href);
  return { billingReturn };
}
