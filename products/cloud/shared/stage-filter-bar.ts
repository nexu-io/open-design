/** React ref for studio filters that share the workspace header when pinned. */
export function stageFilterBar(bar: HTMLElement | null, onPinChange?: (pinned: boolean) => void) {
  const scroller = bar?.closest<HTMLElement>('.om-sa-messages, .om-explore, .om-game-scroll, .otv-home-shell--embedded .otv-home-main');
  // The same-origin TV gallery lives in a separate viewport inside the workspace.
  const frame = scroller?.matches('.otv-home-main') ? scroller.ownerDocument.defaultView?.frameElement : null;
  const stage = (frame ?? scroller)?.closest<HTMLElement>('.om-app-stage-body');
  if (!bar || !scroller || !stage) return;

  let headerHeight = 0;
  const setPinned = (next: boolean) => {
    if (bar.hasAttribute('data-stage-pinned') === next) return;
    bar.toggleAttribute('data-stage-pinned', next);
    frame?.toggleAttribute('data-tv-filters-pinned', next);
    onPinChange?.(next);
  };
  const syncPinned = () => {
    // Split views stick to their own scroll pane and keep the container's wrapping layout.
    if (!bar.hasAttribute('data-stage-filters')) return;
    const bounds = bar.getBoundingClientRect();
    const distance = bounds.top - scroller.getBoundingClientRect().top;
    // A wrapped toolbar shrinks on pin. Measure the stable header to avoid a pin/unpin loop.
    const threshold = bar.hasAttribute('data-pin-on-overlap') ? headerHeight || bounds.height : 1;
    setPinned(scroller.scrollTop > 0 && distance > -1 && distance < threshold);
  };
  const reset = () => {
    bar.removeAttribute('data-stage-filters');
    if (frame) {
      frame.removeAttribute('data-tv-filters');
      scroller.style.removeProperty('--tv-header-height');
    }
    setPinned(false);
  };
  const measure = () => {
    const header = stage.querySelector<HTMLElement>(':scope > .om-stage-top-right-bar, :scope > .om-app-collapsed-bar:not([data-under-top-nav])');
    const actions = header?.querySelector('.om-app-collapsed-bar-right') ?? header?.querySelector(':scope > :not([data-media-tabs])');
    if (!header || !actions || scroller.closest('[data-viewer-open]')) return reset();
    // Narrow frames keep their own sticky row below the host controls.
    if (frame && (frame.clientWidth < 540 || !frame.matches('.om-tv-studio-frame'))) return reset();
    headerHeight = header.getBoundingClientRect().height;
    const bounds = bar.getBoundingClientRect();
    const offset = frame?.getBoundingClientRect().left ?? 0;
    if (frame) {
      frame.setAttribute('data-tv-filters', '');
      scroller.style.setProperty('--tv-header-height', headerHeight + 'px');
    }
    const trigger = header.querySelector('.om-app-collapsed-bar-left');
    const left = trigger ? trigger.getBoundingClientRect().right + 12 - offset - bounds.left : 0;
    const right = bounds.right + offset - actions.getBoundingClientRect().left;
    bar.style.setProperty('--filters-start', Math.max(0, Math.ceil(left)) + 'px');
    bar.style.setProperty('--filters-end', `max(0px, ${right}px + var(--filters-action-gap, 12px))`);
    bar.style.setProperty('--filters-top', '-' + getComputedStyle(scroller).paddingTop);
    bar.style.setProperty('--glass-start', (stage.getBoundingClientRect().left - offset - bounds.left) + 'px');
    bar.style.setProperty('--glass-width', stage.clientWidth + 'px');
    bar.setAttribute('data-stage-filters', '');
    syncPinned();
  };
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
  observer?.observe(scroller);
  observer?.observe(bar);
  stage.querySelectorAll(':scope > :is(.om-stage-top-right-bar, .om-app-collapsed-bar) > *').forEach(action => observer?.observe(action));
  scroller.addEventListener('scroll', syncPinned, { passive: true });
  measure();
  return () => {
    scroller.removeEventListener('scroll', syncPinned);
    observer?.disconnect();
    reset();
  };
}
