import type { StudioUiPreferences } from "../../../../../studio/src/utils/studioUiPreferences.ts";
import { getGameHost } from "../binding.ts";

// Only the shared Super Agent defaults are consumed by the Game workspace.
const key = "hf-studio-ui-preferences";
type Preferences = Pick<StudioUiPreferences,
  "superAgentFollowUpBehavior" | "superAgentPermissionMode" | "superAgentAutoMultimodalGeneration">;

function preferences(raw: unknown): Preferences {
  if (!raw || typeof raw !== "object") return {};
  const { superAgentFollowUpBehavior: follow, superAgentPermissionMode: mode,
    superAgentAutoMultimodalGeneration: automatic } = raw as Preferences;
  return {
    ...(follow === "steer" || follow === "queue" ? { superAgentFollowUpBehavior: follow } : {}),
    ...(mode === "on-request" || mode === "auto" ? { superAgentPermissionMode: mode } : {}),
    ...(typeof automatic === "boolean" ? { superAgentAutoMultimodalGeneration: automatic } : {}),
  };
}

export function readStudioUiPreferences(): Preferences {
  try { return preferences(JSON.parse(getGameHost().storage.read("local", key) ?? "{}")); }
  catch {
    // fail-open: Corrupt preferences fall back to the workspace defaults.
    return {};
  }
}

export function writeStudioUiPreferences(patch: Preferences) {
  try {
    const next = { ...readStudioUiPreferences(), ...preferences(patch) };
    getGameHost().storage.write("local", key, JSON.stringify(next));
  } catch {
    // fail-open: A preferences request can settle after the workspace closes.
  }
}
