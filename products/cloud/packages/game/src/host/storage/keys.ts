import { isStorageKey } from "@opendesignai/contracts";
import { workspaceRetryKey } from "../../../../../shared/chat-submission.ts";
import { sha256Bytes } from "../../../../../tracking/v2/sha256.ts";
import type { Area, GameHost } from "../types.ts";
import manifest from "./manifest.json" with { type: "json" };

export const READ_TASK_RESULT_PREFIX = "motion.super-agent.read-result.";

export const gameStorageConfig = {
  schemaVersion: manifest.schemaVersion,
  legacyKeys: (["local", "session"] as const).flatMap(area =>
    Object.entries(manifest[area]).map(([legacy, key]) => ({ legacy, key, area }))),
};
const rules = [
  ...gameStorageConfig.legacyKeys,
  { legacy: workspaceRetryKey, key: "agent.workspace-retry", area: "session" },
  // Motion owns these migration claims. Game still needs its own runtime keys.
  { legacy: "om-game-sidebar", key: "sidebar", area: "local" },
  { legacy: "om-game-instructions", key: "instructions", area: "local" },
  { legacy: "hf-studio-ui-preferences", key: "agent.preferences", area: "local" },
  // Embedded Design uses the host's private storage without claiming standalone keys.
  { legacy: "od.cloud.state", key: "design.cloud-state", area: "local" },
  { legacy: "od.cloud.state", key: "design.cloud-state", area: "session" },
  { legacy: "open-design:migration-daemon-origin", key: "design.migration-daemon-origin", area: "local" },
];

// Preserve the standalone user:workspace suffix when the host tuple is unambiguous.
export function storageOwner(account: GameHost["account"]) {
  const owner = account.owner();
  if (!owner?.startsWith("[")) return owner;
  try {
    const pair: unknown = JSON.parse(owner);
    if (Array.isArray(pair) && pair.length === 2 &&
        pair.every(part => part === null || (typeof part === "string" && !part.includes(":")))) {
      return pair.join(":");
    }
  } catch {
    // fail-open: A non-JSON owner remains a valid opaque scope.
    return owner;
  }
  return owner;
}

export function targetKey(area: Area, name: string): string {
  for (const { legacy, key, area: expected } of rules) {
    if (area !== expected) continue;
    if (!legacy.endsWith("*")) {
      if (name === legacy) return key;
      continue;
    }
    const prefix = legacy.slice(0, -1);
    if (!name.startsWith(prefix) || name.length === prefix.length) continue;
    return key.slice(0, -1) + name.slice(prefix.length);
  }
  throw new Error("Invalid Game storage key or area");
}

// Long IDs and the viewer-choice epoch separator cannot be used in storage@1 keys.
export function bridgeKey(key: string) {
  if (isStorageKey(key)) return key;
  return "encoded." + Array.from(sha256Bytes(key), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function initialKeys(area: Area, account: GameHost["account"]) {
  const owner = storageOwner(account);
  const scope = account.diskless() ? ":cloud:" + (owner ?? "guest") : "";
  const keys: string[] = [];
  for (const { legacy, key, area: expected } of rules) {
    if (expected !== area || legacy.endsWith("*") || key === "agent.guest-send-draft" || legacy === workspaceRetryKey) continue;
    if (key === "build-wait.v1" && account.diskless()) {
      if (owner) keys.push(legacy + ":" + owner);
    } else if (legacy === "om.game-feed.reactions.v1" && owner) {
      keys.push("om.game-feed.reactions.v2:" + owner);
    } else if (legacy.startsWith("og.remix-flow.") && !legacy.endsWith("strip.v1")) {
      keys.push(legacy + scope);
    } else {
      keys.push(legacy);
    }
  }
  return keys;
}
