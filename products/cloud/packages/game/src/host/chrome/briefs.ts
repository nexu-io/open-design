import href from "../../../../../shared/community-game-briefs.json?url&no-inline";
import { getGameHost } from "../binding.ts";
import type { GameHost } from "../types.ts";

// Community prompts are immutable release data, shared by all accounts.
// The synchronous prompt builder reads this same object at send time.
const briefs: Record<string, unknown> = Object.create(null);
export default briefs;

async function loadCommunityBriefs(host: Pick<GameHost, "api" | "signal">) {
  host.signal.throwIfAborted();
  if (Object.keys(briefs).length) return;
  const response = await host.api.request(new URL(href, import.meta.url), {
    credentials: "omit", redirect: "error", signal: AbortSignal.any([host.signal, AbortSignal.timeout(4000)]),
  });
  if (!response.ok) throw new Error("Failed to load templates");
  const data = await response.json();
  host.signal.throwIfAborted();
  if (!data || typeof data !== "object" || Array.isArray(data) || !Object.keys(data).length) {
    throw new Error("Invalid community template catalog");
  }
  Object.assign(briefs, data);
}

const pending = new WeakMap<AbortSignal, Promise<void>>();

export function prepareCommunityBriefs(host: Pick<GameHost, "api" | "signal"> = getGameHost()) {
  const current = pending.get(host.signal);
  if (current) return current;
  const task = loadCommunityBriefs(host).finally(() => pending.delete(host.signal));
  pending.set(host.signal, task);
  return task;
}
