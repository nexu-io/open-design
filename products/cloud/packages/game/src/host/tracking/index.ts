import type { MountContext } from "@opendesignai/shell-sdk";
import { createTracker, type Tracker } from "@opendesignai/shell-sdk/react";
import { getGameHost } from "../binding.ts";
import type { GameHost } from "../types.ts";

export { default as gameTrackingConfig } from "./manifest.json" with { type: "json" };
export const gameEvents = {
  legacy: [
    "ui_click", "surface_view", "game_create_result", "game_action_result", "game_search_result",
    "studio_notice_shown", "web_publish_result", "entitlement_refresh_result", "upgrade_resume_open",
  ],
  v2: ["element_clicked", "element_viewed", "search_finished", "work_load_finished"],
} as const;

type Protocol = keyof typeof gameEvents;
type Touch = { ref_share_id?: string };
type ReadAttribution = () => { enabled: boolean; firstTouch?: Touch; lastTouch?: Touch };
export type GameEvents = Record<typeof gameEvents[Protocol][number], Record<string, string | number | boolean>>;
type State = {
  tracking: Tracker<GameEvents>;
  readAttribution?: ReadAttribution;
  seen: Map<string, string | null>;
  visitId?: string;
  owner: string | null;
  lastActive: number;
};
const connections = new WeakMap<Pick<GameHost["tracking"], "flush">, State>();
const activationListeners = new Set<() => void>();

export function onTrackingV2Activated(listener: () => void): () => void {
  activationListeners.add(listener);
  return () => {
    activationListeners.delete(listener);
  };
}

export function createGameTracking(
  ctx: Pick<MountContext, "bridge">, signal: AbortSignal, options: { available?: boolean; readAttribution?: ReadAttribution } = {},
) {
  signal.throwIfAborted();
  const tracker = createTracker<GameEvents>();
  if (options.available === false) return tracker;
  const disconnect = tracker.connect(ctx);
  connections.set(tracker, { tracking: tracker, readAttribution: options.readAttribution, seen: new Map(), owner: null, lastActive: Date.now() });
  for (const listener of activationListeners) listener();
  signal.addEventListener("abort", () => {
    connections.delete(tracker);
    disconnect();
  }, { once: true });
  return tracker;
}

export function activeTracking() {
  try {
    const { tracking, account } = getGameHost();
    const state = connections.get(tracking);
    if (!state) return;
    const owner = account.owner();
    const now = Date.now();
    if (state.owner !== owner || now - state.lastActive >= 30 * 60_000 ||
        new Date(now).toDateString() !== new Date(state.lastActive).toDateString()) {
      state.owner = owner;
      state.seen = new Map();
      state.visitId = undefined;
    }
    state.lastActive = now;
    return state;
  } catch {
    // fail-open: A late report after unmount must not interrupt the workspace.
    return;
  }
}

// Reserve before invoking the bridge. A rejected event never falls back to another protocol.
export function dispatch(active: State, event: keyof GameEvents, fields: GameEvents[typeof event], key?: string) {
  const { seen, tracking } = active;
  if (key && seen.has(key)) return "duplicate";
  const entryId = typeof fields.entry_id === "string" ? fields.entry_id : null;
  if (key) seen.set(key, entryId);
  void tracking.track(event, fields).then(receipt => {
    if (key && receipt !== "queued" && receipt !== "duplicate") seen.delete(key);
  }, () => {
    if (key) seen.delete(key);
  });
  return "queued";
}
