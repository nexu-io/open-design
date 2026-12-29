import { modelId, slug, validProperties } from "../../../../../tracking/core.ts";
import { studioEvents } from "../../../../../tracking/events.ts";
import { sanitizeSearchQuery } from "../../../../../tracking/v2/contract.ts";
import { legacyPayload, legacyKey } from "./routes.ts";
import { getGameHost } from "../binding.ts";
import { activeTracking, dispatch, gameEvents } from "./index.ts";

export const newTrackingId = () => crypto.randomUUID();
export const searchKeyword = sanitizeSearchQuery;
export const embeddedView = () => getGameHost().route.current().searchParams.get("embed") === "1";
export const slugField = (key: string, value?: string) => value && slug.test(value) ? { [key]: value } : {};
export function optionId(value: string) {
  const id = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64).replace(/-$/, "");
  return slugField("filter_value", id);
}
export function modelFields(key?: string | null) {
  if (!key) return {};
  const split = key.indexOf(":");
  const provider = split > 0 ? key.slice(0, split) : undefined;
  const model = split > 0 ? key.slice(split + 1) : key;
  if (provider?.startsWith("custom-")) return {};
  return { ...slugField("model_provider", provider), ...(modelId.test(model) ? { model_id: model } : {}) };
}

type Event = typeof gameEvents.legacy[number];

export function send(event: Event, properties: Record<string, unknown>) {
  const active = activeTracking();
  if (!active || !gameEvents.legacy.includes(event)) return;
  const fields = Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== undefined));
  const spec = studioEvents[event].fields;
  if ("studio_id" in spec) fields.studio_id = "game";
  if ("signed_in" in spec) fields.signed_in ??= Boolean(active.owner);
  if (typeof fields.search_keyword === "string") fields.search_keyword = searchKeyword(fields.search_keyword);
  if (!validProperties(studioEvents, event, fields)) return;
  const payload = legacyPayload(event, fields);
  if (payload) dispatch(active, event, payload, legacyKey(event, fields));
}
