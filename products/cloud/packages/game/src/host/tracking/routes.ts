import type { Fields } from "../../../../../tracking/core.ts";
import { deterministicV2EventId } from "../../../../../tracking/v2/contract.ts";
import type { gameEvents } from "./index.ts";
import manifest from "./manifest.json" with { type: "json" };
import clicks from "./pairs.json" with { type: "json" };

type Legacy = typeof gameEvents.legacy[number];
type V2 = typeof gameEvents.v2[number];

// Pending platform/data confirmation. Match Motion's Game surface only where its shell schema exists.
const surface = { product_surface: manifest.product, studio_id: "game" } as const;
const card = ["game_id", "game_source", "game_genre"];

function pick(fields: Fields, keys: string[]) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(fields, key)).map(key => [key, fields[key]]));
}

export function legacyPayload(event: Legacy, fields: Fields): Fields | undefined {
  const { area, element } = fields;
  if (area === "entitlement_modal" && (
    (event === "surface_view" && element === "modal") ||
    (event === "ui_click" && (element === "sign_in" || element === "close_detail"))
  )) {
    return { ...surface, ...pick(fields, ["page_name", "area", "element", "hook_id", "entry_id", "gate_reason", "modality"]) };
  }
  switch (event) {
    case "game_search_result":
      return { ...surface, ...pick(fields, ["search_id", "search_keyword", "query_length", "result_count", "outcome"]) };
    case "game_action_result":
      if (["play", "copy_instruction", "like", "favorite"].includes(String(fields.action)) && fields.outcome !== "unavailable") {
        return { ...surface, ...pick(fields, ["action", "outcome", ...card]) };
      }
      return fields;
    case "ui_click":
      if (clicks.some(({ legacy }) => legacy[0] === area && legacy[1] === element)) {
        return { ...surface, ...pick(fields, ["page_name", "area", "element", "position", ...card]) };
      }
      if (area === "game_market" && (element === "search_focus" || element === "open_collection")) return fields;
      if (area === "game_handoff" && (element === "copy_host_prompt" || fields.target_agent)) return fields;
      return;
    case "surface_view":
      if (area === "game_detail" && element === "detail") {
        return { ...surface, ...pick(fields, ["page_name", "area", "element", ...card]) };
      }
      if (area === "game_market" && element === "banner") return fields;
      return;
    case "entitlement_refresh_result":
      return pick(fields, ["studio_id", "outcome", "hook_id", "entry_id", "modality"]);
    case "game_create_result":
    case "web_publish_result":
    case "studio_notice_shown":
    case "upgrade_resume_open":
      return fields;
  }
}

export function legacyKey(event: Legacy, fields: Fields) {
  switch (event) {
    case "game_create_result": return event + ":" + fields.create_attempt_id;
    // Market search sends legacy first. Other producers also use the v2 work scope.
    case "game_search_result": return deterministicV2EventId("search_finished", String(fields.search_id));
    case "web_publish_result": return event + ":" + fields.publish_attempt_id;
    case "surface_view": return JSON.stringify([event, fields.area, fields.element, fields.game_id, fields.collection_id, fields.entry_id]);
  }
}

// These are the companion calls in gameTracking.ts. Frame loads have their own lifecycle and load_id.
export function isLegacyMirror(event: V2, fields: Fields) {
  const { area, element, option_value: option } = fields;
  if (fields.page !== "studio") return false;
  if (event === "element_viewed") {
    return (area === "template_detail" && element === "detail") ||
      (area === "game_gallery" && element === "banner") ||
      (area === "game_remix" && (element === "remix_ready" || element === "level_clear"));
  }
  return event === "element_clicked" && (
    clicks.some(({ v2 }) => v2[0] === area && v2[1] === element) ||
    (area === "game_detail" && element === "preview_refresh" && (option === "preview_manual_refresh" || option === "preview_auto_refresh")) ||
    (area === "game_handoff" && element === "copy_instruction" && (option === "clipboard_written" || option === "manual_fallback_shown"))
  );
}
