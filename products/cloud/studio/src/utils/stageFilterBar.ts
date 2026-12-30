/** React ref for studio filters that share the workspace header when pinned. */
export function stageFilterBar(bar: HTMLElement | null) {
  const scroller = bar?.closest<HTMLElement>('.om-sa-messages, .om-explore, .om-game-scroll, .om-creation-skills');
  const stage = scroller?.closest<HTMLElement>('.om-app-stage-body');
  if (!bar || !scroller || !stage) return;

  const syncPinned = () => {
    // Split views stick to their own scroll pane and keep the container's wrapping layout.
    if (!bar.hasAttribute('data-stage-filters')) return;
    const distance = bar.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    bar.toggleAttribute('data-stage-pinned', bar.hasAttribute('data-stage-always-pinned') || (scroller.scrollTop > 0 && Math.abs(distance) < 1));
  };
  const measure = () => {
    const header = stage.querySelector<HTMLElement>(':scope > .om-stage-top-right-bar, :scope > .om-app-collapsed-bar:not([data-under-top-nav])');
    const actions = header?.querySelector('.om-app-collapsed-bar-right') ?? header?.querySelector(':scope > :not([data-media-tabs])');
    if (!header || !actions || scroller.closest('[data-viewer-open]')) {
      bar.removeAttribute('data-stage-filters');
      bar.removeAttribute('data-stage-pinned');
      return;
    }
    const bounds = bar.getBoundingClientRect();
    const trigger = header.querySelector('.om-app-collapsed-bar-left');
    const left = trigger ? trigger.getBoundingClientRect().right + 12 - bounds.left : 0;
    const right = bounds.right - actions.getBoundingClientRect().left + 12;
    bar.style.setProperty('--filters-start', Math.max(0, Math.ceil(left)) + 'px');
    bar.style.setProperty('--filters-end', Math.max(0, Math.ceil(right)) + 'px');
    bar.style.setProperty('--filters-top', '-' + getComputedStyle(scroller).paddingTop);
    bar.style.setProperty('--glass-start', (stage.getBoundingClientRect().left - bounds.left) + 'px');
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
    bar.removeAttribute('data-stage-filters');
    bar.removeAttribute('data-stage-pinned');
  };
}
