import { useEffect, useState } from 'react';

// Below this width the docked entry rail auto-collapses (see the
// `@media (max-width: 1080px)` block in styles/home/entry-layout.css). On
// those viewports — phones, portrait tablets, narrow windows — the rail
// toggle opens the rail as an overlay drawer instead of docking it.
// Keep this query and that media block in step.
export const ENTRY_RAIL_DRAWER_QUERY = '(max-width: 1080px)';

export function matchesEntryRailDrawerViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(ENTRY_RAIL_DRAWER_QUERY).matches;
}

/** Whether the entry rail is in drawer mode (viewport at or below 1080px). */
export function useEntryRailDrawerViewport(): boolean {
  const [drawer, setDrawer] = useState(matchesEntryRailDrawerViewport);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(ENTRY_RAIL_DRAWER_QUERY);
    const sync = () => setDrawer(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return drawer;
}
