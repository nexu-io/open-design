export const AGENT_WIDTH_STORAGE_KEY = 'opentv.workspace.agentWidth.v1';
export const DEFAULT_AGENT_WIDTH = 336;
export const MIN_AGENT_WIDTH = 280;
export const MAX_AGENT_WIDTH = 720;

export function readSavedAgentWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(AGENT_WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < MIN_AGENT_WIDTH || parsed > MAX_AGENT_WIDTH) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeSavedAgentWidth(width: number | null): void {
  try {
    if (width === null) {
      window.localStorage.removeItem(AGENT_WIDTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AGENT_WIDTH_STORAGE_KEY, String(Math.round(width)));
    }
  } catch {
    // ignore storage failures in private browsing
  }
}
