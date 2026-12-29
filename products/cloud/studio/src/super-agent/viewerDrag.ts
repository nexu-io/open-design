/** Geometry and bounds are captured once by the caller. Moves only write the
 * preview and separator, leaving React and persistence to the final commit. */
export function startViewerDrag(
  divider: HTMLElement,
  pane: HTMLElement,
  pointerId: number,
  horizontal: boolean,
  sizeAt: (coordinate: number) => number,
  commit: (size: number | undefined) => void,
) {
  const { width, flexBasis } = pane.style;
  const initialValue = divider.getAttribute('aria-valuenow');
  let finished = false;
  let frame: number | undefined;
  let coordinate: number;
  let size: number | undefined;

  const paint = () => {
    frame = undefined;
    size = sizeAt(coordinate);
    if (!horizontal) pane.style.width = size + 'px';
    pane.style.flexBasis = size + 'px';
    divider.setAttribute('aria-valuenow', String(size));
  };
  const move = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    coordinate = horizontal ? event.clientY : event.clientX;
    frame ??= requestAnimationFrame(paint);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', finish);
    divider.removeEventListener('lostpointercapture', end);
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (divider.hasPointerCapture?.(pointerId)) divider.releasePointerCapture(pointerId);
  };
  const finish = () => {
    finished = true;
    cleanup();
    if (frame !== undefined) paint();
    commit(size);
  };
  const end = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    if (event.type === 'pointerup' && (frame !== undefined || size !== undefined)) {
      const last = horizontal ? event.clientY : event.clientX;
      if (last !== coordinate) {
        coordinate = last;
        if (frame === undefined) paint();
      }
    }
    finish();
  };
  try {
    divider.setPointerCapture?.(pointerId);
  } catch {
    console.debug('Preview pointer capture unavailable, using window listeners.');
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', finish);
  divider.addEventListener('lostpointercapture', end);
  // Effect cleanup can interrupt a painted drag before React commits the size.
  return () => {
    if (finished) return;
    finished = true;
    cleanup();
    if (size === undefined) return;
    if (!horizontal) pane.style.width = width;
    pane.style.flexBasis = flexBasis;
    if (initialValue === null) divider.removeAttribute('aria-valuenow');
    else divider.setAttribute('aria-valuenow', initialValue);
  };
}
