import { gameShellTarget } from './gameShell';
import { publicUrl, studioHref } from './publicBase';

export const WORKSPACE_LOCATION_CHANGED = 'motion:workspace-location';
const entryKey = 'openmotionHistoryIndex';
const sessionKey = 'openmotionHistorySession';
const sourceKey = 'openmotionHistorySource';
const settingsSourceKey = 'openmotionSettingsSource';

export type WorkspaceSource = { href: string; index: number; sidebarSearch?: true };
type WorkspaceNavigationContext = { page: WorkspaceSource | null; settings: WorkspaceSource | null; selectedAgentMode?: string | null; newProjectVisit?: number | null };
export type WorkspaceLocationState = {
  selectedAgentMode?: string | null;
  newProjectVisit?: number | null;
  [sourceKey]?: WorkspaceSource | null;
  [settingsSourceKey]?: WorkspaceSource | null;
};

type RouterHistoryBridge = {
  navigate: (to: string | number, options?: { replace?: boolean; state?: WorkspaceLocationState }) => Promise<void> | void;
  getLocationState: () => unknown;
  getIndex: () => number | null;
};

let activeBridge: RouterHistoryBridge | null = null;
let fallbackSessionCounter = 0;
// Chromium/Electron evicts session history entries past a 50-entry window.
const BROWSER_HISTORY_ENTRY_LIMIT = 50;
const liveNewProjectEntries = new Map<number, number>();
const discardedNewProjectVisits = new Set<number>();

export function discardNewProjectVisit(visit: number): void {
  discardedNewProjectVisits.add(visit);
}

export function isNewProjectVisitDiscarded(visit: number): boolean {
  return discardedNewProjectVisits.has(visit);
}

export function recordNewProjectHistoryNavigation(
  action: 'PUSH' | 'REPLACE' | 'POP',
  index: number,
  visit: number | null,
): void {
  if (action === 'PUSH') {
    for (const recordedIndex of liveNewProjectEntries.keys()) {
      if (recordedIndex >= index || index - recordedIndex >= BROWSER_HISTORY_ENTRY_LIMIT) {
        liveNewProjectEntries.delete(recordedIndex);
      }
    }
  } else if (action === 'REPLACE') {
    liveNewProjectEntries.delete(index);
  }
  if (typeof visit === 'number' && Number.isSafeInteger(visit)) {
    liveNewProjectEntries.set(index, visit);
  }
}

export function resetNewProjectHistoryTracking(): void {
  liveNewProjectEntries.clear();
  discardedNewProjectVisits.clear();
}

export function isNewProjectVisitInHistory(visit: number): boolean {
  for (const recordedVisit of liveNewProjectEntries.values()) {
    if (recordedVisit === visit) return true;
  }
  return false;
}

function generateSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackSessionCounter += 1;
  return `om-${Date.now().toString(36)}-${fallbackSessionCounter.toString(36)}`;
}

/**
 * Connect the active React Router Data Router instance so history mutations
 * flow through the Data Router (`location.state` + `idx`) instead of raw
 * `history.pushState`.
 */
export function registerWorkspaceHistoryBridge(bridge: RouterHistoryBridge | null): () => void {
  activeBridge = bridge;
  if (!bridge) resetNewProjectHistoryTracking();
  return () => {
    if (activeBridge === bridge) {
      activeBridge = null;
      resetNewProjectHistoryTracking();
    }
  };
}

export function workspaceHistoryIndex(): number | null {
  const fromBridge = activeBridge?.getIndex();
  if (typeof fromBridge === 'number' && Number.isSafeInteger(fromBridge) && fromBridge >= 0) {
    return fromBridge;
  }
  const legacy = history.state?.[entryKey];
  if (Number.isSafeInteger(legacy) && legacy >= 0) return legacy;
  const rrIdx = history.state?.idx;
  if (Number.isSafeInteger(rrIdx) && rrIdx >= 0) return rrIdx;
  return null;
}

export function workspaceHistorySession(): string | null {
  const value = history.state?.[sessionKey];
  return typeof value === 'string' && value ? value : null;
}

export function initializeWorkspaceHistory() {
  if (activeBridge) return;
  if (workspaceHistoryIndex() === null || workspaceHistorySession() === null) {
    const session = generateSessionToken();
    history.replaceState(
      { ...history.state, [entryKey]: 0, [sessionKey]: session, [sourceKey]: null, [settingsSourceKey]: null },
      '',
      location.href,
    );
  }
}

function readSourceFromRecord(record: Record<string, unknown> | null | undefined, key: string): WorkspaceSource | null {
  const source = record?.[key] as WorkspaceSource | null | undefined;
  const index = workspaceHistoryIndex();
  if (!source || index === null || !Number.isSafeInteger(source.index) || source.index < 0 || source.index >= index) return null;
  if (typeof source.href !== 'string' || !source.href.startsWith(location.origin + '/')) return null;
  return source;
}

export function readLocationWorkspaceSource(locationState: unknown): WorkspaceSource | null {
  const fromLocation = readSourceFromRecord(locationState as Record<string, unknown> | null | undefined, sourceKey);
  if (fromLocation) return fromLocation;
  return workspaceHistorySource();
}

function readWorkspaceSource(key: string): WorkspaceSource | null {
  const fromBridge = readSourceFromRecord(activeBridge?.getLocationState() as Record<string, unknown> | null | undefined, key);
  if (fromBridge) return fromBridge;
  const fromUsr = readSourceFromRecord(history.state?.usr as Record<string, unknown> | null | undefined, key);
  if (fromUsr) return fromUsr;
  return readSourceFromRecord(history.state as Record<string, unknown> | null | undefined, key);
}

export function workspaceHistorySource(): WorkspaceSource | null {
  return readWorkspaceSource(sourceKey);
}

export function workspaceSelectedAgentMode(): string | null {
  const state = (activeBridge ? activeBridge.getLocationState() : history.state?.usr ?? history.state) as WorkspaceLocationState | null;
  return state?.selectedAgentMode ?? null;
}

export function workspaceNewProjectVisit(): number | null {
  const state = (activeBridge ? activeBridge.getLocationState() : history.state?.usr ?? history.state) as WorkspaceLocationState | null;
  return typeof state?.newProjectVisit === 'number' && Number.isSafeInteger(state.newProjectVisit) ? state.newProjectVisit : null;
}

export function workspaceSettingsSource(): WorkspaceSource | null {
  return readWorkspaceSource(settingsSourceKey);
}

export function restoreWorkspaceSource(source: WorkspaceSource): boolean {
  const index = workspaceHistoryIndex();
  if (index === null || index <= source.index) return false;
  const delta = source.index - index;
  if (activeBridge) void activeBridge.navigate(delta);
  else history.go(delta);
  return true;
}

/**
 * Navigate through the active Data Router (or legacy History fallback) and
 * resolve once the router navigation has committed.
 */
export function navigateWorkspaceHistory(
  target: string | URL,
  replace = false,
  sources?: WorkspaceNavigationContext,
): Promise<void> {
  // Compare and route on internal paths; the router basename or the History wrapper adds the merged-site prefix.
  const currentHref = studioHref(location.href);
  const url = new URL(studioHref(new URL(target, location.href).href), location.href);
  if (url.origin !== location.origin) throw new Error('Workspace navigation must stay on this origin');
  const relativeTarget = `${url.pathname}${url.search}${url.hash}`;

  const hasNewProjectVisit = sources?.newProjectVisit !== undefined && sources.newProjectVisit !== null;
  const sourceState: WorkspaceLocationState = sources ? {
    [sourceKey]: sources.page,
    [settingsSourceKey]: sources.settings,
    ...(sources.selectedAgentMode || workspaceSelectedAgentMode()
      ? { selectedAgentMode: sources.selectedAgentMode ?? null }
      : {}),
    ...(sources.newProjectVisit !== undefined
      ? { newProjectVisit: sources.newProjectVisit }
      : {}),
  } : {};

  if (activeBridge) {
    const existing = (activeBridge.getLocationState() as WorkspaceLocationState | null | undefined) ?? {};
    const shouldReplace = replace || (url.href === currentHref && !hasNewProjectVisit);
    const baseState = shouldReplace ? existing : { ...existing, newProjectVisit: null };
    const nextState = sources ? { ...baseState, ...sourceState } : baseState;
    const stateChanged = Boolean(
      sources && (
        existing[sourceKey] !== sources.page || existing[settingsSourceKey] !== sources.settings
        || (existing.selectedAgentMode ?? null) !== (sources.selectedAgentMode ?? null)
        || (existing.newProjectVisit ?? null) !== (sources.newProjectVisit ?? null)
      ),
    );
    if (url.href !== currentHref || stateChanged) {
      return Promise.resolve(
        activeBridge.navigate(relativeTarget, { replace: shouldReplace, state: nextState }),
      ).then(() => {
        window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
      });
    }
    window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
    return Promise.resolve();
  }

  const game = gameShellTarget(url);
  if (game) {
    if (replace) location.replace(publicUrl(game));
    else location.assign(publicUrl(game));
    return Promise.resolve();
  }

  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex()!;
  const session = workspaceHistorySession()!;
  const isReplace = (url.href === currentHref && !hasNewProjectVisit) || replace;
  const visit = sources?.newProjectVisit !== undefined
    ? (typeof sources.newProjectVisit === 'number' && Number.isSafeInteger(sources.newProjectVisit) ? sources.newProjectVisit : null)
    : (isReplace ? workspaceNewProjectVisit() : null);
  if (isReplace) {
    if (url.href !== currentHref || Object.entries(sourceState).some(([key, value]) => history.state?.[key] !== value)) {
      history.replaceState({ ...history.state, ...sourceState }, '', url);
    }
    recordNewProjectHistoryNavigation('REPLACE', index, visit);
  } else {
    const nextIndex = index + 1;
    history.pushState({ [entryKey]: nextIndex, [sessionKey]: session, ...sourceState }, '', url);
    recordNewProjectHistoryNavigation('PUSH', nextIndex, visit);
  }
  window.dispatchEvent(new Event(WORKSPACE_LOCATION_CHANGED));
  return Promise.resolve();
}

/** Keep history identity when the editor updates its hash or the shell resolves a project. */
export function writeWorkspaceHistory(
  target: string | URL,
  replace = false,
  sources?: WorkspaceNavigationContext,
): void {
  void navigateWorkspaceHistory(target, replace, sources);
}
