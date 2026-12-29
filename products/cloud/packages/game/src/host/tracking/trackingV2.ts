import {
  V2_EVENT_SPECS, deterministicV2EventId, generateRandomUuid, sanitizeSearchQuery, sanitizeSnakeEnum, sanitizeV2EntityId,
  type V2ElementClickedProps, type V2ElementViewedProps, type V2FieldSpec,
  type V2SearchFinishedProps, type V2WorkLoadFinishedProps,
} from "../../../../../tracking/v2/contract.ts";
import { getGameHost } from "../binding.ts";
import { gamePage, relativeGamePath } from "../router/routes.ts";
import { activeTracking, dispatch, onTrackingV2Activated, type gameEvents } from "./index.ts";
import { isLegacyMirror } from "./routes.ts";

export { onTrackingV2Activated };

type Event = typeof gameEvents.v2[number];
type Context = { viewKey?: string; traceId?: string; studio?: string; workType?: string };

export const isTrackingV2Protocol = () => Boolean(activeTracking());

function permittedVisit() {
  const active = activeTracking();
  try {
    if (active?.readAttribution?.().enabled === true) return active;
  } catch {
    // fail-open: A disconnected attribution bridge must not interrupt the composer.
  }
  if (active) active.visitId = undefined;
  return undefined;
}

export const isTrackingV2Active = () => Boolean(permittedVisit());

// The shared composer needs an in-memory scope only. The shell owns wire IDs.
export function getV2VisitId() {
  const active = permittedVisit();
  if (!active) return undefined;
  return active.visitId ??= generateRandomUuid();
}

export function getV2ActivePageContext() {
  if (!isTrackingV2Protocol()) return null;
  const { route, basePath } = getGameHost();
  const url = route.current();
  const path = relativeGamePath(url.pathname, basePath);
  if (path === null) return null;
  const page = gamePage(url, path);
  const game = { studio: "game", workType: "game" } as const;
  if (page.chatId) return { ...game, page: "chat", scene: "game" } as const;
  if (sanitizeV2EntityId(page.requestedGameId)) return { ...game, page: "work_detail", scene: "game" } as const;
  return { ...game, page: "studio", scene: page.browseGameNews ? "community" : page.browseGameTemplates ? "templates" : "game" } as const;
}

export function readV2ShareReferral(): { refShareId?: string } {
  const active = activeTracking();
  if (!active) return {};
  try {
    // Business requests bypass tracking@1. Require current permission even for URL referrals.
    const attribution = active.readAttribution?.();
    if (attribution?.enabled !== true) return {};
    const query = getGameHost().route.current().searchParams.get("od_ref_share");
    for (const candidate of [query, attribution.lastTouch?.ref_share_id, attribution.firstTouch?.ref_share_id]) {
      const refShareId = sanitizeV2EntityId(candidate);
      if (refShareId) return { refShareId };
    }
  } catch {
    // fail-open: Unavailable attribution must not block creating or remixing a game.
  }
  return {};
}

function cleanField(rule: V2FieldSpec, value: unknown) {
  if (rule.type === "integer") {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= (rule.min ?? 0) ? value : undefined;
  }
  if (rule.type === "boolean") return typeof value === "boolean" ? value : undefined;
  if (typeof value !== "string") return;
  if (rule.allowFreeText) return sanitizeSearchQuery(value) || undefined;
  if (rule.type === "string") return sanitizeV2EntityId(value);
  if (rule.open_enum) return sanitizeSnakeEnum(value);
  if (rule.enumValues?.includes(value)) return value;
}

function recordWithEntryId(event: Event, props: object, context?: Context) {
  const active = activeTracking();
  const fallbackEntryId = sanitizeV2EntityId((props as { entry_id?: string }).entry_id);
  if (!active) return { status: "disabled" as const, entryId: fallbackEntryId };
  const fields: Record<string, string | boolean | number> = { studio: "game", work_type: "game" };
  for (const [key, rule] of Object.entries(V2_EVENT_SPECS[event].fields)) {
    const value = cleanField(rule, (props as Record<string, unknown>)[key]);
    if (value !== undefined) fields[key] = value;
    else if (rule.required) return { status: "invalid" as const, entryId: fallbackEntryId };
  }
  if (isLegacyMirror(event, fields)) return { status: "disabled" as const, entryId: fallbackEntryId };
  if (fields.page && !fields.scene) {
    const page = getV2ActivePageContext();
    if (page && page.page === fields.page) fields.scene = page.scene;
  }
  if (fields.hook_id) fields.entry_id ??= generateRandomUuid();
  if (event === "work_load_finished") {
    if (fields.load_scene === "share_page" && !fields.share_id) return { status: "invalid" as const, entryId: fallbackEntryId };
    if (["gallery", "share_page"].includes(String(fields.load_scene)) && fields.is_owner_view === undefined) return { status: "invalid" as const, entryId: fallbackEntryId };
    if (fields.outcome === "failure" && (!fields.failure_code || !fields.failure_category)) return { status: "invalid" as const, entryId: fallbackEntryId };
    fields.trace_id = sanitizeV2EntityId(context?.traceId) ?? fields.load_id;
  }

  let key: string | undefined;
  if (event === "search_finished" || event === "work_load_finished") {
    const id = event === "search_finished" ? fields.search_id : fields.load_id;
    if (typeof id !== "string") return { status: "invalid" as const, entryId: fallbackEntryId };
    key = deterministicV2EventId(event, id);
    fields.event_id = key;
  }
  if (event === "element_viewed") key = JSON.stringify([
    event, fields.page, fields.scene, fields.area, fields.element, fields.hook_id,
    fields.work_id, fields.template_id, fields.share_id, sanitizeSnakeEnum(context?.viewKey?.replaceAll(":", "_")),
  ]);
  if (key && active.seen.has(key)) {
    return { status: "duplicate" as const, entryId: active.seen.get(key) ?? fallbackEntryId };
  }
  const status = dispatch(active, event, fields, key);
  return { status, entryId: typeof fields.entry_id === "string" ? fields.entry_id : fallbackEntryId };
}

function record(event: Event, props: object, context?: Context) {
  return recordWithEntryId(event, props, context).status;
}

const duration = (value: number) => Math.max(0, Math.min(86_400_000, Math.round(value)));
export const trackV2ElementClicked = (props: V2ElementClickedProps, ctx?: Context) => record("element_clicked", props, ctx);
export const trackV2ElementViewed = (props: V2ElementViewedProps, ctx?: Context) => record("element_viewed", props, ctx);
export const trackV2ElementViewedWithEntryId = (props: V2ElementViewedProps, ctx?: Context) => recordWithEntryId("element_viewed", props, ctx);
export const trackV2SearchFinished = (props: V2SearchFinishedProps, ctx?: Context) =>
  record("search_finished", { ...props, duration_ms: duration(props.duration_ms), result_count: Math.max(0, Math.round(props.result_count)) }, ctx);
export const trackV2WorkLoadFinished = (props: V2WorkLoadFinishedProps, ctx?: Context) =>
  record("work_load_finished", { ...props, duration_ms: duration(props.duration_ms) }, ctx);
