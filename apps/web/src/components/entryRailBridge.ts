// Bridge between EntryShell (the owner of the entry nav-rail open state) and
// chrome that lives in a sibling React tree — the pinned Home tab's sidebar
// toggle in WorkspaceTabsBar. Kept in a leaf module so the tabs bar can share
// this contract without importing the whole EntryShell module graph.

// Persisted entry nav-rail open/collapsed state. EntryShell owns the writes;
// outside chrome only reads it to seed the pinned toggle's `aria-expanded`
// before the first state event arrives.
export const RAIL_OPEN_STORAGE_KEY = 'od.entry.railOpen';

// Window event dispatched by chrome outside the entry tree (the pinned Home
// tab's sidebar toggle in WorkspaceTabsBar) to expand/collapse the entry rail.
export const ENTRY_RAIL_TOGGLE_EVENT = 'od:entry-rail-toggle';

// Window event dispatched by chrome outside the entry tree (the search button
// that now sits in the chrome row beside the rail toggle) to open the ⌘K
// project search palette, which EntryShell owns.
export const ENTRY_SEARCH_OPEN_EVENT = 'od:entry-search-open';

// Window event dispatched by EntryShell whenever the rail open state changes,
// with `detail: { open: boolean }`, so outside chrome can mirror the state
// (the pinned toggle's `aria-expanded`).
export const ENTRY_RAIL_STATE_EVENT = 'od:entry-rail-state';

// Breakpoint where the docked entry rail switches to an overlay drawer
// (must match `@media (max-width: 1080px)` in `home/entry-layout.css`).
export const ENTRY_RAIL_NARROW_QUERY = '(max-width: 1080px)';

export function isNarrowEntryRailViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(ENTRY_RAIL_NARROW_QUERY).matches;
}

export function readStoredRailOpen(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(RAIL_OPEN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}
