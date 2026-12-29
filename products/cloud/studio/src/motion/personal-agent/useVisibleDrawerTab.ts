import { useLayoutEffect, type RefObject } from 'react';

export function useVisibleDrawerTab(ref: RefObject<HTMLDivElement | null>, selection: string) {
  useLayoutEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    const selected = rail.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!selected) return;

    let lastOffset = rail.scrollLeft;
    const reveal = () => {
      if (!rail.clientWidth || rail.scrollWidth <= rail.clientWidth) return;
      const bounds = rail.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left || tab.right > bounds.right) {
        rail.scrollBy({ left: tab.left - bounds.left + (tab.width - bounds.width) / 2, behavior: 'instant' });
      }
      lastOffset = rail.scrollLeft;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      // Arrow visibility changes the rail width. Follow that reflow without undoing a manual scroll.
      if (rail.scrollLeft === lastOffset || entries.some(entry => entry.target !== rail)) reveal();
    });
    observer.observe(rail);
    observer.observe(rail.closest('.om-pa-drawer') ?? rail);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [ref, selection]);
}
