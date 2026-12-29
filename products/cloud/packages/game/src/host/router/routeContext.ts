import { useLocation } from "react-router";
import { sanitizeV2EntityId } from "../../../../../tracking/v2/contract.ts";
import type { ResolvedV2RouteContext } from "../../../../../studio/src/router/V2RouteContext";
import { gamePage } from "./routes.ts";

export function useV2RouteContext(): ResolvedV2RouteContext {
  const { search, pathname } = useLocation();
  const page = gamePage({ searchParams: new URLSearchParams(search) }, pathname);
  const game = { suppressed: false, studio: "game", workType: "game" } as const;
  if (page.chatId) return { ...game, page: "chat", scene: "game" };
  const workId = sanitizeV2EntityId(page.requestedGameId);
  if (workId) return { ...game, page: "work_detail", scene: "game", workId };
  const scene = page.browseGameNews ? "community" : page.browseGameTemplates ? "templates" : "game";
  return { ...game, page: "studio", scene };
}
